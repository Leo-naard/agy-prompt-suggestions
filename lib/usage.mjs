import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginDataDir } from './paths.mjs';

const USAGE_VERSION = 1;
const MAX_DAYS_RETAINED = 90;

function emptyBucket() {
  return {
    turns: 0,
    warmups: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0
  };
}

function toLocalDateKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function sanitizeCount(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function normalizeBucket(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    turns: sanitizeCount(src.turns),
    warmups: sanitizeCount(src.warmups),
    inputTokens: sanitizeCount(src.inputTokens),
    cacheReadTokens: sanitizeCount(src.cacheReadTokens),
    outputTokens: sanitizeCount(src.outputTokens),
    thinkingTokens: sanitizeCount(src.thinkingTokens)
  };
}

function addIntoBucket(bucket, delta) {
  bucket.turns += sanitizeCount(delta.turns);
  bucket.warmups += sanitizeCount(delta.warmups);
  bucket.inputTokens += sanitizeCount(delta.inputTokens);
  bucket.cacheReadTokens += sanitizeCount(delta.cacheReadTokens);
  bucket.outputTokens += sanitizeCount(delta.outputTokens);
  bucket.thinkingTokens += sanitizeCount(delta.thinkingTokens);
}

function decorateBucket(bucket) {
  const b = normalizeBucket(bucket);
  const totalInput = b.inputTokens + b.cacheReadTokens;
  const cacheHitRate = totalInput > 0 ? Math.round((b.cacheReadTokens / totalInput) * 1000) / 10 : 0;
  return {
    ...b,
    avgInputPerTurn: b.turns > 0 ? Math.round(b.inputTokens / b.turns) : 0,
    avgOutputPerTurn: b.turns > 0 ? Math.round(b.outputTokens / b.turns) : 0,
    avgTotalInputPerTurn: b.turns > 0 ? Math.round(totalInput / b.turns) : 0,
    cacheHitRate
  };
}

function createEmptyState({ importedFromCli = false } = {}) {
  return {
    version: USAGE_VERSION,
    importedFromCli: Boolean(importedFromCli),
    updatedAt: new Date().toISOString(),
    totals: emptyBucket(),
    byDate: {},
    byDateModel: {},
    byModel: {}
  };
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyState();
  const byDate = {};
  if (raw.byDate && typeof raw.byDate === 'object') {
    for (const [k, v] of Object.entries(raw.byDate)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k)) {
        byDate[k] = normalizeBucket(v);
      }
    }
  }
  const byDateModel = {};
  if (raw.byDateModel && typeof raw.byDateModel === 'object') {
    for (const [dateKey, modelsObj] of Object.entries(raw.byDateModel)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !modelsObj || typeof modelsObj !== 'object') continue;
      const normalizedModels = {};
      for (const [mKey, bucket] of Object.entries(modelsObj)) {
        const key = String(mKey || '').trim();
        if (key) normalizedModels[key] = normalizeBucket(bucket);
      }
      if (Object.keys(normalizedModels).length > 0) {
        byDateModel[dateKey] = normalizedModels;
      }
    }
  }
  const byModel = {};
  if (raw.byModel && typeof raw.byModel === 'object') {
    for (const [k, v] of Object.entries(raw.byModel)) {
      const key = String(k || '').trim();
      if (key) byModel[key] = normalizeBucket(v);
    }
  }
  return {
    version: USAGE_VERSION,
    importedFromCli: Boolean(raw.importedFromCli),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    totals: normalizeBucket(raw.totals),
    byDate,
    byDateModel,
    byModel
  };
}

function pruneOldDates(byDate, byDateModel) {
  const keys = Object.keys(byDate).sort();
  if (keys.length > MAX_DAYS_RETAINED) {
    const dropCount = keys.length - MAX_DAYS_RETAINED;
    for (let i = 0; i < dropCount; i += 1) {
      delete byDate[keys[i]];
      if (byDateModel) delete byDateModel[keys[i]];
    }
  }
  if (byDateModel) {
    const dmKeys = Object.keys(byDateModel).sort();
    if (dmKeys.length > MAX_DAYS_RETAINED) {
      const dropCount = dmKeys.length - MAX_DAYS_RETAINED;
      for (let i = 0; i < dropCount; i += 1) {
        delete byDateModel[dmKeys[i]];
      }
    }
  }
}

function calcPathSizeBytes(targetPath) {
  try {
    const st = fs.lstatSync(targetPath);
    if (!st.isDirectory()) return st.size || 0;
    let total = 0;
    for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
      total += calcPathSizeBytes(path.join(targetPath, entry.name));
    }
    return total;
  } catch {
    return 0;
  }
}

export function cleanSuggesterCliHistory({
  cliDir = path.join(os.homedir(), '.gemini', 'antigravity-cli'),
  keepRecent = 1,
  minAgeMs = 60 * 1000,
  nowMs = Date.now()
} = {}) {
  const brainDir = path.join(cliDir, 'brain');
  let entries;
  try {
    entries = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return { cleanedCount: 0, freedBytes: 0, keptCount: 0 };
  }

  const matched = [];
  for (const dirent of entries) {
    if (!dirent.isDirectory()) continue;
    const id = dirent.name;
    if (!/^[a-zA-Z0-9._-]+$/.test(id)) continue;
    const transcriptPath = path.join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
    let mtimeMs = 0;
    let headText = '';
    try {
      const st = fs.statSync(transcriptPath);
      mtimeMs = st.mtimeMs;
      const fd = fs.openSync(transcriptPath, 'r');
      try {
        const buf = Buffer.alloc(4096);
        const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
        headText = buf.subarray(0, bytesRead).toString('utf8');
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      continue;
    }
    if (!headText.includes('下一句提示词预测器')) continue;
    matched.push({ id, mtimeMs });
  }

  matched.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const safeKeep = Math.max(0, Number(keepRecent) || 0);
  const safeAge = Math.max(0, Number(minAgeMs) || 0);

  let cleanedCount = 0;
  let freedBytes = 0;
  let keptCount = 0;

  matched.forEach((item, index) => {
    const isTooRecent = index < safeKeep || (safeAge > 0 && nowMs - item.mtimeMs < safeAge);
    if (isTooRecent) {
      keptCount += 1;
      return;
    }
    const targets = [
      path.join(brainDir, item.id),
      path.join(cliDir, 'conversations', `${item.id}.db`),
      path.join(cliDir, 'conversations', `${item.id}.db-wal`),
      path.join(cliDir, 'conversations', `${item.id}.db-shm`),
      path.join(cliDir, 'conversations', `${item.id}.pb`),
      path.join(cliDir, 'presence', `${item.id}.lock`)
    ];
    let removedAny = false;
    for (const target of targets) {
      if (!fs.existsSync(target)) continue;
      freedBytes += calcPathSizeBytes(target);
      try {
        fs.rmSync(target, { recursive: true, force: true });
        removedAny = true;
      } catch {}
    }
    if (removedAny) cleanedCount += 1;
  });

  return { cleanedCount, freedBytes, keptCount };
}

export function scanCliHistoryBaseline({
  cliBrainDir = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain')
} = {}) {
  const state = createEmptyState({ importedFromCli: true });
  let entries;
  try {
    entries = fs.readdirSync(cliBrainDir, { withFileTypes: true });
  } catch {
    return state;
  }

  for (const dirent of entries) {
    if (!dirent.isDirectory()) continue;
    const transcriptPath = path.join(cliBrainDir, dirent.name, '.system_generated', 'logs', 'transcript.jsonl');
    let raw;
    let mtimeDate;
    try {
      const st = fs.statSync(transcriptPath);
      mtimeDate = toLocalDateKey(st.mtime);
      raw = fs.readFileSync(transcriptPath, 'utf8');
    } catch {
      continue;
    }

    const lines = raw.split('\n');
    let isAgps = false;
    for (let i = 0; i < Math.min(lines.length, 6); i += 1) {
      if (lines[i] && lines[i].includes('下一句提示词预测器')) {
        isAgps = true;
        break;
      }
    }
    if (!isAgps) continue;

    let model = 'unknown';
    let sessionTurnIndex = 0;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let obj;
      try {
        obj = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const lineDate = obj && typeof obj.timestamp === 'string' && obj.timestamp
        ? toLocalDateKey(obj.timestamp)
        : mtimeDate;

      const stack = [obj];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur || typeof cur !== 'object') continue;
        if (Array.isArray(cur)) {
          for (const item of cur) {
            if (item && typeof item === 'object') stack.push(item);
          }
          continue;
        }
        if (model === 'unknown' && typeof cur.model === 'string' && cur.model.trim()) {
          model = cur.model.trim();
        }
        if ('input_tokens' in cur && 'output_tokens' in cur) {
          const delta = {
            turns: 1,
            warmups: sessionTurnIndex === 0 ? 1 : 0,
            inputTokens: sanitizeCount(cur.input_tokens),
            cacheReadTokens: sanitizeCount(cur.cache_read_tokens),
            outputTokens: sanitizeCount(cur.output_tokens),
            thinkingTokens: sanitizeCount(cur.thinking_tokens)
          };
          sessionTurnIndex += 1;
          addIntoBucket(state.totals, delta);
          if (!state.byDate[lineDate]) state.byDate[lineDate] = emptyBucket();
          addIntoBucket(state.byDate[lineDate], delta);
          if (!state.byDateModel[lineDate]) state.byDateModel[lineDate] = {};
          if (!state.byDateModel[lineDate][model]) state.byDateModel[lineDate][model] = emptyBucket();
          addIntoBucket(state.byDateModel[lineDate][model], delta);
          if (!state.byModel[model]) state.byModel[model] = emptyBucket();
          addIntoBucket(state.byModel[model], delta);
        }
        for (const val of Object.values(cur)) {
          if (val && typeof val === 'object') stack.push(val);
        }
      }
    }
  }

  pruneOldDates(state.byDate, state.byDateModel);
  state.updatedAt = new Date().toISOString();
  return state;
}

export function createUsageStore({
  dataDir = pluginDataDir(),
  cliBrainDir = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain'),
  importBaseline = true
} = {}) {
  const filePath = path.join(dataDir, 'usage.json');
  let state = null;

  function writeToDisk(next) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, filePath);
    } catch {}
  }

  function ensureLoaded() {
    if (state) return state;
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        state = normalizeState(parsed);
        return state;
      }
    } catch {}
    state = importBaseline
      ? scanCliHistoryBaseline({ cliBrainDir })
      : createEmptyState({ importedFromCli: false });
    writeToDisk(state);
    return state;
  }

  function record({ model = 'unknown', usage = null, isWarmup = false, timestamp = new Date() } = {}) {
    if (!usage || typeof usage !== 'object') return getSummary();
    const cur = ensureLoaded();
    const modelKey = String(model || 'unknown').trim() || 'unknown';
    const dateKey = toLocalDateKey(timestamp);
    const delta = {
      turns: 1,
      warmups: isWarmup ? 1 : 0,
      inputTokens: sanitizeCount(usage.input_tokens ?? usage.inputTokens),
      cacheReadTokens: sanitizeCount(usage.cache_read_tokens ?? usage.cacheReadTokens),
      outputTokens: sanitizeCount(usage.output_tokens ?? usage.outputTokens),
      thinkingTokens: sanitizeCount(usage.thinking_tokens ?? usage.thinkingTokens)
    };
    if (delta.inputTokens === 0 && delta.cacheReadTokens === 0 && delta.outputTokens === 0 && delta.thinkingTokens === 0) {
      return getSummary();
    }
    addIntoBucket(cur.totals, delta);
    if (!cur.byDate[dateKey]) cur.byDate[dateKey] = emptyBucket();
    addIntoBucket(cur.byDate[dateKey], delta);
    if (!cur.byDateModel[dateKey]) cur.byDateModel[dateKey] = {};
    if (!cur.byDateModel[dateKey][modelKey]) cur.byDateModel[dateKey][modelKey] = emptyBucket();
    addIntoBucket(cur.byDateModel[dateKey][modelKey], delta);
    if (!cur.byModel[modelKey]) cur.byModel[modelKey] = emptyBucket();
    addIntoBucket(cur.byModel[modelKey], delta);
    pruneOldDates(cur.byDate, cur.byDateModel);
    cur.updatedAt = new Date().toISOString();
    writeToDisk(cur);
    return getSummary();
  }

  function reset() {
    state = createEmptyState({ importedFromCli: true });
    writeToDisk(state);
    return getSummary();
  }

  function getSummary(now = new Date()) {
    const cur = ensureLoaded();
    const todayKey = toLocalDateKey(now);
    const sortModels = (obj) =>
      Object.entries(obj || {})
        .map(([model, bucket]) => ({
          model,
          ...decorateBucket(bucket)
        }))
        .sort((a, b) => b.turns - a.turns || b.inputTokens - a.inputTokens);
    const models = sortModels(cur.byModel);
    const todayModels = sortModels(cur.byDateModel && cur.byDateModel[todayKey]);
    return {
      todayDate: todayKey,
      importedFromCli: cur.importedFromCli,
      updatedAt: cur.updatedAt,
      today: decorateBucket(cur.byDate[todayKey] || emptyBucket()),
      total: decorateBucket(cur.totals),
      models,
      todayModels
    };
  }

  return {
    filePath,
    record,
    reset,
    getSummary
  };
}
