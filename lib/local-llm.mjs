import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_LOCAL_BASE_URL = 'http://127.0.0.1:18800/v1';
const LOCAL_PROBE_TIMEOUT_MS = 4000;
const LOCAL_CHAT_TIMEOUT_MS = 35000;

export function normalizeLocalBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_LOCAL_BASE_URL;
  if (!/^https?:\/\//i.test(trimmed)) return DEFAULT_LOCAL_BASE_URL;
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function discoverSplashBaseUrls({ home = os.homedir() } = {}) {
  const runtimeDir = path.join(home, 'Library', 'Application Support', 'Splash', 'runtime');
  let names;
  try {
    names = fs.readdirSync(runtimeDir);
  } catch {
    return [];
  }
  const found = [];
  for (const name of names) {
    const m = /^serve-(\d+)\.json$/.exec(name);
    if (!m) continue;
    const port = Number(m[1]);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) continue;
    const recordPath = path.join(runtimeDir, name);
    try {
      const st = fs.statSync(recordPath);
      const data = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
      if (data?.phase !== 'ready' || !isPidAlive(data?.pid)) continue;
      found.push({ url: `http://127.0.0.1:${port}/v1`, mtimeMs: st.mtimeMs });
    } catch {}
  }
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.map((x) => x.url);
}

function buildCandidateUrls(baseUrl, { home = os.homedir() } = {}) {
  const primary = normalizeLocalBaseUrl(baseUrl);
  const candidates = [primary];
  // Auto-discover live Splash runtime ports when using default Splash endpoint
  if (primary === DEFAULT_LOCAL_BASE_URL || primary === 'http://localhost:18800/v1') {
    for (const url of discoverSplashBaseUrls({ home })) {
      if (!candidates.includes(url)) candidates.push(url);
    }
  }
  return candidates;
}

function buildHeaders(apiKey) {
  const headers = { 'Content-Type': 'application/json' };
  const key = String(apiKey || '').trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

async function fetchJsonWithTimeout(url, options, timeoutMs, fetchImpl) {
  const controller = new AbortController();
  const externalSignal = options?.signal;
  const onExternalAbort = () => controller.abort(externalSignal.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const res = await fetchImpl(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    return { ok: res.ok, status: res.status, json, text };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function listLocalModels({
  baseUrl = DEFAULT_LOCAL_BASE_URL,
  apiKey = '',
  timeoutMs = LOCAL_PROBE_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  home = os.homedir()
} = {}) {
  const candidates = buildCandidateUrls(baseUrl, { home });
  let lastError = '无法连接本地 LLM 服务';

  for (const url of candidates) {
    try {
      const res = await fetchJsonWithTimeout(
        `${url}/models`,
        { method: 'GET', headers: buildHeaders(apiKey) },
        timeoutMs,
        fetchImpl
      );
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const rawList = Array.isArray(res.json?.data)
        ? res.json.data
        : Array.isArray(res.json?.models)
          ? res.json.models
          : [];
      const models = rawList
        .map((item) => {
          const id = String(item?.id || item?.name || '').trim();
          if (!id) return null;
          return {
            id,
            ownedBy: String(item?.owned_by || '').trim()
          };
        })
        .filter(Boolean);
      return {
        ok: true,
        baseUrl: url,
        models,
        error: ''
      };
    } catch (err) {
      lastError = err?.name === 'AbortError' ? '连接超时' : (err?.message || '连接失败');
    }
  }

  return {
    ok: false,
    baseUrl: candidates[0],
    models: [],
    error: lastError
  };
}

function normalizeOpenAiUsage(rawUsage) {
  if (!rawUsage || typeof rawUsage !== 'object') return null;
  const promptTotal = Number(rawUsage.prompt_tokens ?? rawUsage.input_tokens ?? 0) || 0;
  const cached = Number(
    rawUsage.prompt_tokens_details?.cached_tokens ??
      rawUsage.cache_read_tokens ??
      0
  ) || 0;
  const freshInput = Math.max(0, promptTotal - cached);
  const outputTokens = Number(rawUsage.completion_tokens ?? rawUsage.output_tokens ?? 0) || 0;
  const thinkingTokens = Number(
    rawUsage.completion_tokens_details?.reasoning_tokens ??
      rawUsage.thinking_tokens ??
      0
  ) || 0;
  return {
    input_tokens: freshInput,
    cache_read_tokens: cached,
    output_tokens: outputTokens,
    thinking_tokens: thinkingTokens
  };
}

export async function requestLocalSuggestion({
  baseUrl = DEFAULT_LOCAL_BASE_URL,
  model = '',
  apiKey = '',
  systemPrompt = '',
  userPrompt = '',
  reasoningEffort = 'low',
  maxTokens = 1024,
  temperature = 0.3,
  timeoutMs = LOCAL_CHAT_TIMEOUT_MS,
  signal = undefined,
  fetchImpl = globalThis.fetch,
  home = os.homedir()
} = {}) {
  let targetUrl = normalizeLocalBaseUrl(baseUrl);
  let targetModel = String(model || '').trim();

  if (!targetModel) {
    const listed = await listLocalModels({ baseUrl: targetUrl, apiKey, fetchImpl, home });
    if (!listed.ok || listed.models.length === 0) {
      return {
        completed: false,
        text: '',
        model: '',
        baseUrl: listed.baseUrl,
        usage: null,
        error: listed.error || '本地服务未返回可用模型'
      };
    }
    targetUrl = listed.baseUrl;
    targetModel = listed.models[0].id;
  }

  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: userPrompt });

  const makePayload = (includeEffort) => {
    const body = {
      model: targetModel,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: false
    };
    if (includeEffort && reasoningEffort) {
      body.reasoning_effort = reasoningEffort;
    }
    return body;
  };

  const candidates = buildCandidateUrls(targetUrl, { home });
  let lastError = '本地推理失败';

  for (const url of candidates) {
    try {
      let res = await fetchJsonWithTimeout(
        `${url}/chat/completions`,
        {
          method: 'POST',
          headers: buildHeaders(apiKey),
          body: JSON.stringify(makePayload(Boolean(reasoningEffort))),
          signal
        },
        timeoutMs,
        fetchImpl
      );

      // Some OpenAI-compatible servers (e.g. older Ollama/LM Studio) reject unknown `reasoning_effort` with HTTP 400
      if (!res.ok && res.status === 400 && reasoningEffort) {
        res = await fetchJsonWithTimeout(
          `${url}/chat/completions`,
          {
            method: 'POST',
            headers: buildHeaders(apiKey),
            body: JSON.stringify(makePayload(false)),
            signal
          },
          timeoutMs,
          fetchImpl
        );
      }

      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }

      const choice = Array.isArray(res.json?.choices) ? res.json.choices[0] : null;
      const content = String(choice?.message?.content ?? choice?.text ?? '').trim();
      const finishReason = String(choice?.finish_reason || '').toLowerCase();
      const usage = normalizeOpenAiUsage(res.json?.usage);
      if (!content && finishReason === 'length') {
        return {
          completed: false,
          text: '',
          model: String(res.json?.model || targetModel),
          baseUrl: url,
          usage,
          error: '输出被截断（正文为空）'
        };
      }
      return {
        completed: true,
        text: content,
        model: String(res.json?.model || targetModel),
        baseUrl: url,
        usage,
        error: ''
      };
    } catch (err) {
      if (signal?.aborted) {
        return { completed: false, text: '', model: targetModel, baseUrl: url, usage: null, error: 'aborted' };
      }
      lastError = err?.name === 'AbortError' ? '推理超时' : (err?.message || '连接失败');
    }
  }

  return {
    completed: false,
    text: '',
    model: targetModel,
    baseUrl: candidates[0],
    usage: null,
    error: lastError
  };
}
