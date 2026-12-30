import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  DEFAULT_LOCAL_BASE_URL,
  listLocalModels,
  normalizeLocalBaseUrl,
  requestLocalSuggestion
} from '../lib/local-llm.mjs';
import { createPromptSuggestionEngine } from '../lib/engine.mjs';
import { renderAuxPaneHtml, startSidecarWebUi } from '../lib/web-ui.mjs';

function makeJsonResponse(status, obj) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(obj);
    }
  };
}

function createMockChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stderr.resume = () => {};
  child.killed = false;
  child.exitCode = null;
  child.signals = [];
  child.stdin = {
    write() { return true; },
    end() {}
  };
  child.kill = (sig = 'SIGTERM') => {
    child.signals.push(sig);
    child.killed = true;
    child.exitCode = 0;
    child.emit('exit', 0, sig);
    return true;
  };
  return child;
}

test('normalizeLocalBaseUrl normalizes endpoints and rejects non-http schemes', () => {
  assert.equal(normalizeLocalBaseUrl(''), DEFAULT_LOCAL_BASE_URL);
  assert.equal(normalizeLocalBaseUrl('http://127.0.0.1:11434'), 'http://127.0.0.1:11434/v1');
  assert.equal(normalizeLocalBaseUrl('http://127.0.0.1:18800/v1/'), 'http://127.0.0.1:18800/v1');
  assert.equal(normalizeLocalBaseUrl('file:///etc/passwd'), DEFAULT_LOCAL_BASE_URL);
});

test('requestLocalSuggestion auto-selects first model, maps usage, and retries without reasoning_effort on HTTP 400', async () => {
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith('/models')) {
      return makeJsonResponse(200, {
        data: [{ id: 'local/Qwen4-35B', owned_by: 'splash' }]
      });
    }
    if (url.endsWith('/chat/completions')) {
      const body = JSON.parse(opts.body);
      if ('reasoning_effort' in body) {
        return makeJsonResponse(400, { error: 'unsupported parameter: reasoning_effort' });
      }
      return makeJsonResponse(200, {
        model: 'local/Qwen4-35B',
        choices: [{ message: { content: '帮我跑一下单元测试' } }],
        usage: {
          prompt_tokens: 900,
          completion_tokens: 42,
          prompt_tokens_details: { cached_tokens: 300 },
          completion_tokens_details: { reasoning_tokens: 20 }
        }
      });
    }
    return makeJsonResponse(404, {});
  };

  const listed = await listLocalModels({ baseUrl: 'http://127.0.0.1:19999/v1', fetchImpl: mockFetch });
  assert.equal(listed.ok, true);
  assert.equal(listed.models[0].id, 'local/Qwen4-35B');

  const res = await requestLocalSuggestion({
    baseUrl: 'http://127.0.0.1:19999/v1',
    model: '',
    systemPrompt: 'system rules',
    userPrompt: 'snapshot',
    fetchImpl: mockFetch
  });
  assert.equal(res.completed, true);
  assert.equal(res.text, '帮我跑一下单元测试');
  assert.equal(res.model, 'local/Qwen4-35B');
  assert.deepEqual(res.usage, {
    input_tokens: 600,
    cache_read_tokens: 300,
    output_tokens: 42,
    thinking_tokens: 20
  });
  assert.equal(calls.filter((c) => c.url.endsWith('/chat/completions')).length, 2, 'should retry once without reasoning_effort on 400');
});

test('engine routes to local LLM without spawning agy, records usage, and supports optional fallback to agy', async () => {
  const spawned = [];
  const recordedUsage = [];
  let failLocal = false;

  const cfg = {
    enabled: true,
    provider: 'local',
    model: 'gemini-helium-low',
    localBaseUrl: 'http://127.0.0.1:19998/v1',
    localModel: 'local/Qwen4-35B',
    localFallbackToAgy: false,
    contextMode: 'compact'
  };

  const mockFetch = async (url) => {
    if (failLocal) {
      throw new Error('ECONNREFUSED');
    }
    if (url.endsWith('/chat/completions')) {
      return makeJsonResponse(200, {
        model: 'local/Qwen4-35B',
        choices: [{ message: { content: '同步推送到我的 Fork' } }],
        usage: { prompt_tokens: 820, completion_tokens: 28 }
      });
    }
    return makeJsonResponse(200, { data: [{ id: 'local/Qwen4-35B' }] });
  };

  const engine = createPromptSuggestionEngine({
    getConfig: () => cfg,
    resolveBin: () => '/usr/local/bin/agy',
    onUsage: (entry) => recordedUsage.push(entry),
    fetchImpl: mockFetch,
    spawnImpl: () => {
      const c = createMockChild();
      spawned.push(c);
      return c;
    }
  });

  // 1. Local LLM succeeds without spawning agy
  const r1 = await engine.suggestWithMeta({
    fingerprint: 'fp-local-1',
    conversationId: 'c1',
    scopeId: 's1',
    lastUser: '加完本地 LLM 了吗',
    lastAssistant: '已经加上了。'
  });
  assert.deepEqual(r1, { completed: true, suggestion: '同步推送到我的 Fork' });
  assert.equal(spawned.length, 0, 'local provider must not spawn agy CLI');
  assert.equal(recordedUsage.length, 1);
  assert.equal(recordedUsage[0].model, 'local/Qwen4-35B');
  assert.equal(recordedUsage[0].usage.input_tokens, 820);

  // 2. Local fails with fallback disabled -> returns uncompleted without spawning agy
  failLocal = true;
  const r2 = await engine.suggestWithMeta({
    fingerprint: 'fp-local-2',
    conversationId: 'c1',
    scopeId: 's1',
    lastUser: '测试',
    lastAssistant: '完成'
  });
  assert.deepEqual(r2, { completed: false, suggestion: '' });
  assert.equal(spawned.length, 0);

  // 3. Local fails with fallback enabled -> falls back to agy CLI
  cfg.localFallbackToAgy = true;
  const p3 = engine.suggestWithMeta({
    fingerprint: 'fp-local-3',
    conversationId: 'c1',
    scopeId: 's1',
    lastUser: '兜底测试',
    lastAssistant: '已触发兜底'
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(spawned.length, 1, 'fallback should spawn agy CLI when local LLM fails');
  spawned[0].stdout.emit('data', JSON.stringify({ event: 'init' }) + '\n');
  spawned[0].stdout.emit('data', JSON.stringify({ event: 'result', result: { response: '检查本地服务状态' } }) + '\n');
  const r3 = await p3;
  assert.deepEqual(r3, { completed: true, suggestion: '检查本地服务状态' });

  // 4. syncState refreshes localActiveModel when localModel/localBaseUrl changes
  cfg.localModel = 'qwen3:8b';
  engine.syncState();
  assert.equal(engine.getStatus().activeModel, 'qwen3:8b');
  assert.equal(engine.getStatus().localLastOk, null);

  engine.stop({ terminateAll: true });
});

test('requestLocalSuggestion treats empty content with finish_reason=length as incomplete', async () => {
  const mockFetch = async () =>
    makeJsonResponse(200, {
      model: 'local/Qwen4-35B',
      choices: [{ message: { content: '' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 600, completion_tokens: 1024 }
    });
  const res = await requestLocalSuggestion({
    baseUrl: 'http://127.0.0.1:19997/v1',
    model: 'local/Qwen4-35B',
    systemPrompt: 'sys',
    userPrompt: 'usr',
    fetchImpl: mockFetch
  });
  assert.equal(res.completed, false);
  assert.match(res.error, /截断/);
});

test('web UI inline script is valid and /api/local/test endpoint responds', async () => {
  const html = renderAuxPaneHtml({ version: '1.2.2' });
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1);
  new Function(scripts[0]);

  const port = 49300 + Math.floor(Math.random() * 400);
  const close = await startSidecarWebUi({
    port,
    token: 'tok-local',
    version: '1.2.2',
    getStatus: () => ({ settings: { enabled: true, provider: 'local' }, cdp: {}, engine: { provider: 'local', localLastOk: true } }),
    onTestLocalLlm: async ({ baseUrl }) => ({
      ok: true,
      baseUrl: baseUrl || DEFAULT_LOCAL_BASE_URL,
      models: [{ id: 'local/Qwen4-35B' }]
    })
  });

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/local/test`, {
      method: 'POST',
      headers: { 'x-sidecar-token': 'tok-local', 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'http://127.0.0.1:18800/v1' })
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.models[0].id, 'local/Qwen4-35B');
  } finally {
    await close();
  }
});
