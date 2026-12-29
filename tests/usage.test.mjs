import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { cleanSuggesterCliHistory, createUsageStore, scanCliHistoryBaseline } from '../lib/usage.mjs';
import { createPromptSuggestionEngine } from '../lib/engine.mjs';
import { renderAuxPaneHtml, startSidecarWebUi } from '../lib/web-ui.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeTranscript(cliBrainDir, sessionId, lines) {
  const logDir = path.join(cliBrainDir, sessionId, '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(path.join(logDir, 'transcript.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
}

function createMockChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stderr.resume = () => {};
  child.killed = false;
  child.exitCode = null;
  child.stdin = {
    destroyed: false,
    writableEnded: false,
    lines: [],
    write(chunk) {
      this.lines.push(String(chunk));
      return true;
    },
    end() {
      this.writableEnded = true;
    }
  };
  child.kill = () => {
    child.killed = true;
    child.exitCode = 0;
    child.emit('exit', 0, null);
    return true;
  };
  return child;
}

test('scanCliHistoryBaseline imports only prompt-suggestion sessions and computes averages and cache hit rate', () => {
  const cliBrainDir = makeTempDir('agps-cli-brain-');
  try {
    writeTranscript(cliBrainDir, 'sess-agps-1', [
      { timestamp: '2026-12-28T10:00:00Z', prompt: '你是一个无状态的聊天输入框「下一句提示词预测器」', model: 'gemini-helium-low' },
      { timestamp: '2026-12-28T10:00:01Z', usage: { input_tokens: 20000, cache_read_tokens: 0, output_tokens: 20 } },
      { timestamp: '2026-12-28T10:01:00Z', usage: { input_tokens: 2000, cache_read_tokens: 18000, output_tokens: 60 } }
    ]);
    writeTranscript(cliBrainDir, 'sess-other-1', [
      { timestamp: '2026-12-28T11:00:00Z', prompt: '普通的日常对话', model: 'claude-sonnet-5-5-low' },
      { timestamp: '2026-12-28T11:00:02Z', usage: { input_tokens: 99999, cache_read_tokens: 0, output_tokens: 999 } }
    ]);

    const dataDir = makeTempDir('agps-usage-data-');
    try {
      const store = createUsageStore({ dataDir, cliBrainDir, importBaseline: true });
      const summary = store.getSummary(new Date('2026-12-28T12:00:00Z'));

      assert.equal(summary.importedFromCli, true);
      assert.equal(summary.total.turns, 2);
      assert.equal(summary.total.warmups, 1);
      assert.equal(summary.total.inputTokens, 22000);
      assert.equal(summary.total.cacheReadTokens, 18000);
      assert.equal(summary.total.outputTokens, 80);
      assert.equal(summary.total.avgInputPerTurn, 11000);
      assert.equal(summary.total.avgOutputPerTurn, 40);
      assert.equal(summary.total.cacheHitRate, 45);
      assert.equal(summary.models.length, 1);
      assert.equal(summary.models[0].model, 'gemini-helium-low');
      assert.ok(fs.existsSync(store.filePath));
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(cliBrainDir, { recursive: true, force: true });
  }
});

test('createUsageStore records usage, persists across reloads, and reset does not re-import baseline', () => {
  const cliBrainDir = makeTempDir('agps-cli-brain-reset-');
  const dataDir = makeTempDir('agps-usage-reset-');
  try {
    writeTranscript(cliBrainDir, 'sess-agps-old', [
      { timestamp: '2026-12-27T10:00:00Z', prompt: '下一句提示词预测器', model: 'gemini-4-hydrogen-low' },
      { timestamp: '2026-12-27T10:00:01Z', usage: { input_tokens: 10000, cache_read_tokens: 5000, output_tokens: 50 } }
    ]);

    const store1 = createUsageStore({ dataDir, cliBrainDir, importBaseline: true });
    assert.equal(store1.getSummary().total.turns, 1);

    const now = new Date('2026-12-28T15:00:00Z');
    store1.record({
      model: 'gemini-helium-low',
      isWarmup: false,
      timestamp: now,
      usage: { input_tokens: 4000, cache_read_tokens: 16000, output_tokens: 100 }
    });

    const store2 = createUsageStore({ dataDir, cliBrainDir, importBaseline: true });
    const reloaded = store2.getSummary(now);
    assert.equal(reloaded.total.turns, 2);
    assert.equal(reloaded.today.turns, 1);
    assert.equal(reloaded.today.avgInputPerTurn, 4000);
    assert.equal(reloaded.today.cacheHitRate, 80);
    assert.equal(reloaded.models.length, 2);
    assert.equal(reloaded.todayModels.length, 1);
    assert.equal(reloaded.todayModels[0].model, 'gemini-helium-low');
    assert.equal(reloaded.todayModels[0].turns, 1);

    const afterReset = store2.reset();
    assert.equal(afterReset.total.turns, 0);
    assert.equal(afterReset.models.length, 0);

    const store3 = createUsageStore({ dataDir, cliBrainDir, importBaseline: true });
    assert.equal(store3.getSummary(now).total.turns, 0, 'reset state should persist without re-importing baseline');
  } finally {
    fs.rmSync(cliBrainDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('engine forwards result.usage to onUsage across consecutive suggestion turns', async () => {
  const recorded = [];
  const children = [];
  const engine = createPromptSuggestionEngine({
    getConfig: () => ({ enabled: true, model: 'gemini-helium-low' }),
    resolveBin: () => '/usr/local/bin/agy',
    onUsage: (entry) => recorded.push(entry),
    idleTimeoutMs: 0,
    spawnImpl: () => {
      const c = createMockChild();
      children.push(c);
      return c;
    }
  });

  const p1 = engine.suggestWithMeta({
    fingerprint: 'fp-usage-1',
    conversationId: 'conv-1',
    scopeId: 'scope-1',
    lastUser: '检查测试',
    lastAssistant: '测试全部通过。'
  });

  const child = children[0];
  assert.ok(child);
  child.stdout.emit('data', JSON.stringify({ event: 'init', init: { model: 'gemini-helium-low' } }) + '\n');
  child.stdout.emit(
    'data',
    JSON.stringify({
      event: 'result',
      result: {
        response: '顺便帮我提交 PR',
        usage: { input_tokens: 18000, cache_read_tokens: 0, output_tokens: 24 }
      }
    }) + '\n'
  );

  const r1 = await p1;
  assert.equal(r1.completed, true);
  assert.equal(r1.suggestion, '顺便帮我提交 PR');

  const p2 = engine.suggestWithMeta({
    fingerprint: 'fp-usage-2',
    conversationId: 'conv-1',
    scopeId: 'scope-1',
    lastUser: '顺便帮我提交 PR',
    lastAssistant: '已提交 PR。'
  });
  child.stdout.emit(
    'data',
    JSON.stringify({
      event: 'result',
      result: {
        response: '帮我看一下 CI 状态',
        usage: { input_tokens: 1500, cache_read_tokens: 17500, output_tokens: 30 }
      }
    }) + '\n'
  );

  const r2 = await p2;
  assert.equal(r2.completed, true);
  assert.equal(r2.suggestion, '帮我看一下 CI 状态');
  assert.equal(recorded.length, 2);
  assert.equal(recorded[0].isWarmup, false);
  assert.equal(recorded[0].model, 'gemini-helium-low');
  assert.equal(recorded[0].usage.input_tokens, 18000);
  assert.equal(recorded[1].isWarmup, false);
  assert.equal(recorded[1].usage.cache_read_tokens, 17500);

  engine.stop({ terminateAll: true });
});

test('web UI renders valid inline script and serves usage status, reset, and cli clean endpoints', async () => {
  const html = renderAuxPaneHtml({ version: '1.2.2' });
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1);
  new Function(scripts[0]);
  assert.ok(scripts[0].includes('document.hidden'), 'status polling should pause when pane is hidden');
  assert.ok(scripts[0].includes('visibilitychange'), 'pane should refresh immediately on becoming visible');

  const dataDir = makeTempDir('agps-webui-usage-');
  const store = createUsageStore({ dataDir, importBaseline: false });
  store.record({
    model: 'gemini-helium-low',
    isWarmup: false,
    usage: { input_tokens: 3000, cache_read_tokens: 12000, output_tokens: 45 }
  });

  const port = 49100 + Math.floor(Math.random() * 500);
  const close = await startSidecarWebUi({
    port,
    token: 'tok-usage',
    version: '1.2.2',
    getStatus: () => ({ settings: { enabled: true, model: 'gemini-helium-low' }, cdp: {}, engine: {}, usage: store.getSummary() }),
    onCleanCliHistory: () => ({ cleanedCount: 2, freedBytes: 2048, keptCount: 1 }),
    onResetUsage: () => store.reset()
  });

  try {
    const stRes = await fetch(`http://127.0.0.1:${port}/api/status`, {
      headers: { 'x-sidecar-token': 'tok-usage' }
    });
    assert.equal(stRes.status, 200);
    const stJson = await stRes.json();
    assert.equal(stJson.usage.total.turns, 1);
    assert.equal(stJson.usage.total.avgInputPerTurn, 3000);
    assert.equal(stJson.usage.todayModels.length, 1);

    const cleanRes = await fetch(`http://127.0.0.1:${port}/api/cli/clean`, {
      method: 'POST',
      headers: { 'x-sidecar-token': 'tok-usage', 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(cleanRes.status, 200);
    const cleanJson = await cleanRes.json();
    assert.equal(cleanJson.ok, true);
    assert.equal(cleanJson.cleanedCount, 2);

    const rstRes = await fetch(`http://127.0.0.1:${port}/api/usage/reset`, {
      method: 'POST',
      headers: { 'x-sidecar-token': 'tok-usage', 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(rstRes.status, 200);
    const rstJson = await rstRes.json();
    assert.equal(rstJson.ok, true);
    assert.equal(rstJson.usage.total.turns, 0);
  } finally {
    await close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('cleanSuggesterCliHistory removes only old prompt-suggestion CLI sessions and preserves normal & recent ones', () => {
  const cliDir = makeTempDir('agps-cli-clean-');
  const brainDir = path.join(cliDir, 'brain');
  const convDir = path.join(cliDir, 'conversations');
  const presDir = path.join(cliDir, 'presence');
  fs.mkdirSync(convDir, { recursive: true });
  fs.mkdirSync(presDir, { recursive: true });

  try {
    const oldTime = new Date(Date.now() - 10 * 60 * 1000);
    const newerTime = new Date(Date.now() - 5 * 60 * 1000);

    writeTranscript(brainDir, 'agps-old-1', [{ prompt: '下一句提示词预测器', model: 'gemini-helium-low' }]);
    fs.writeFileSync(path.join(convDir, 'agps-old-1.db'), 'x'.repeat(1024));
    fs.writeFileSync(path.join(presDir, 'agps-old-1.lock'), 'lock');
    fs.utimesSync(path.join(brainDir, 'agps-old-1', '.system_generated', 'logs', 'transcript.jsonl'), oldTime, oldTime);

    writeTranscript(brainDir, 'agps-recent-1', [{ prompt: '下一句提示词预测器', model: 'gemini-helium-low' }]);
    fs.writeFileSync(path.join(convDir, 'agps-recent-1.db'), 'y'.repeat(512));
    fs.utimesSync(path.join(brainDir, 'agps-recent-1', '.system_generated', 'logs', 'transcript.jsonl'), newerTime, newerTime);

    writeTranscript(brainDir, 'normal-cli-1', [{ prompt: '普通 CLI 任务对话', model: 'gemini-4-neon-medium' }]);
    fs.writeFileSync(path.join(convDir, 'normal-cli-1.db'), 'z'.repeat(2048));
    fs.utimesSync(path.join(brainDir, 'normal-cli-1', '.system_generated', 'logs', 'transcript.jsonl'), oldTime, oldTime);

    const res = cleanSuggesterCliHistory({ cliDir, keepRecent: 1, minAgeMs: 60 * 1000 });
    assert.equal(res.cleanedCount, 1);
    assert.equal(res.keptCount, 1);
    assert.ok(res.freedBytes >= 1024);

    assert.equal(fs.existsSync(path.join(brainDir, 'agps-old-1')), false, 'old suggester brain dir should be removed');
    assert.equal(fs.existsSync(path.join(convDir, 'agps-old-1.db')), false, 'old suggester db should be removed');
    assert.equal(fs.existsSync(path.join(presDir, 'agps-old-1.lock')), false, 'old suggester lock should be removed');
    assert.equal(fs.existsSync(path.join(brainDir, 'agps-recent-1')), true, 'most recent suggester session should be kept');
    assert.equal(fs.existsSync(path.join(brainDir, 'normal-cli-1')), true, 'normal CLI session must NEVER be touched');
    assert.equal(fs.existsSync(path.join(convDir, 'normal-cli-1.db')), true, 'normal CLI db must NEVER be touched');
  } finally {
    fs.rmSync(cliDir, { recursive: true, force: true });
  }
});

test('scanCliHistoryBaseline returns empty state gracefully when CLI directory is missing', () => {
  const missingDir = path.join(os.tmpdir(), 'agps-non-existent-' + Date.now());
  const state = scanCliHistoryBaseline({ cliBrainDir: missingDir });
  assert.equal(state.importedFromCli, true);
  assert.equal(state.totals.turns, 0);
});
