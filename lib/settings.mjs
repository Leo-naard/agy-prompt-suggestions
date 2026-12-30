import fs from 'node:fs';
import path from 'node:path';
import { pluginDataDir } from './paths.mjs';
import { DEFAULT_LOCAL_BASE_URL, normalizeLocalBaseUrl } from './local-llm.mjs';

export const DEFAULT_MODEL = 'gemini-4-hydrogen-low';
export const DEFAULT_CONTEXT_MODE = 'compact';
export const DEFAULT_PROVIDER = 'agy';

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  provider: DEFAULT_PROVIDER,
  model: DEFAULT_MODEL,
  localBaseUrl: DEFAULT_LOCAL_BASE_URL,
  localModel: '',
  localFallbackToAgy: false,
  autoRelaunch: true,
  contextMode: DEFAULT_CONTEXT_MODE
});

export function sanitizeModelId(raw) {
  const s = String(raw || '').trim();
  if (!s || s.startsWith('-') || !/^[a-zA-Z0-9._:/-]+$/.test(s)) {
    return DEFAULT_MODEL;
  }
  return s;
}

export function sanitizeProvider(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'local') return 'local';
  return DEFAULT_PROVIDER;
}

export function sanitizeLocalModelId(raw) {
  const s = String(raw || '').trim();
  if (!s || s.startsWith('-') || s.length > 160 || /[\r\n]/.test(s)) {
    return '';
  }
  return s;
}

export function sanitizeContextMode(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'full') return 'full';
  return DEFAULT_CONTEXT_MODE;
}

export function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: src.enabled !== false,
    provider: sanitizeProvider(src.provider),
    model: sanitizeModelId(src.model),
    localBaseUrl: normalizeLocalBaseUrl(src.localBaseUrl),
    localModel: sanitizeLocalModelId(src.localModel),
    localFallbackToAgy: Boolean(src.localFallbackToAgy),
    autoRelaunch: src.autoRelaunch !== false,
    contextMode: sanitizeContextMode(src.contextMode)
  };
}

export function createSettingsStore({ dataDir = pluginDataDir() } = {}) {
  const filePath = path.join(dataDir, 'settings.json');
  const listeners = new Set();
  let cached = null;
  let lastMtimeMs = -1;

  function readFromDisk() {
    try {
      const st = fs.statSync(filePath);
      if (cached && st.mtimeMs === lastMtimeMs) {
        return cached;
      }
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      cached = normalizeSettings(parsed);
      lastMtimeMs = st.mtimeMs;
      return cached;
    } catch {
      if (!cached) {
        cached = { ...DEFAULT_SETTINGS };
      }
      return cached;
    }
  }

  function writeToDisk(next) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    try {
      lastMtimeMs = fs.statSync(filePath).mtimeMs;
    } catch {
      lastMtimeMs = Date.now();
    }
  }

  function get() {
    return { ...readFromDisk() };
  }

  function set(patch = {}) {
    const prev = readFromDisk();
    const next = normalizeSettings({
      ...prev,
      ...(patch && typeof patch === 'object' ? patch : {})
    });
    const changed =
      prev.enabled !== next.enabled ||
      prev.provider !== next.provider ||
      prev.model !== next.model ||
      prev.localBaseUrl !== next.localBaseUrl ||
      prev.localModel !== next.localModel ||
      prev.localFallbackToAgy !== next.localFallbackToAgy ||
      prev.autoRelaunch !== next.autoRelaunch ||
      prev.contextMode !== next.contextMode;
    cached = next;
    writeToDisk(next);
    if (changed) {
      for (const fn of listeners) {
        try {
          fn({ ...next }, { ...prev });
        } catch {}
      }
    }
    return { ...next };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    filePath,
    get,
    set,
    subscribe
  };
}
