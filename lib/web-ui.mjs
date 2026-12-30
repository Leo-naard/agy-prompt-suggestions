import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { manualLaunchCommand } from './paths.mjs';
import { DEFAULT_MODEL_FAMILIES } from './engine.mjs';

function findPreloadJs(env = process.env) {
  const candidates = [
    env.ANTIGRAVITY_APP_DATA_DIR &&
      join(env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js')
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        return readFileSync(p, 'utf8');
      } catch {}
    }
  }
  return '';
}

function readJsonBody(req, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON 格式无效'));
      }
    });
    req.on('error', reject);
  });
}

export function renderAuxPaneHtml({ version = '1.0.0', launchCommand = manualLaunchCommand() } = {}) {
  const safeVersion = String(version).replace(/[<>&"']/g, '');
  const safeCmd = JSON.stringify(String(launchCommand || ''));
  const defaultFamiliesJson = JSON.stringify(DEFAULT_MODEL_FAMILIES);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>下一句预测</title>
  <script src="/preload.js"></script>
  <style>
    :root {
      color-scheme: light dark;
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    body {
      margin: 0;
      padding: 14px;
      background: var(--background, #fafafa);
      color: var(--foreground, #1f2328);
      font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .stack {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .title {
      font-size: 14px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .version {
      font-size: 11px;
      color: var(--muted-foreground, #6b7280);
      font-weight: 400;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11.5px;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid var(--border, rgba(127,127,127,0.22));
      background: var(--card, rgba(127,127,127,0.06));
      white-space: nowrap;
    }
    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #94a3b8;
    }
    .dot.ok { background: #10b981; }
    .dot.warn { background: #f59e0b; }
    .dot.err { background: #ef4444; }
    .card {
      border: 1px solid var(--border, rgba(127,127,127,0.22));
      background: var(--card, rgba(127,127,127,0.04));
      border-radius: 10px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .label {
      font-weight: 500;
    }
    .desc {
      font-size: 12px;
      color: var(--muted-foreground, #6b7280);
      margin-top: 2px;
    }
    .switch {
      position: relative;
      width: 36px;
      height: 20px;
      flex: 0 0 auto;
    }
    .switch input {
      opacity: 0;
      width: 0;
      height: 0;
    }
    .slider {
      position: absolute;
      inset: 0;
      border-radius: 999px;
      background: rgba(127,127,127,0.32);
      cursor: pointer;
      transition: background 140ms ease;
    }
    .slider::before {
      content: "";
      position: absolute;
      width: 14px;
      height: 14px;
      left: 3px;
      top: 3px;
      border-radius: 50%;
      background: #ffffff;
      transition: transform 140ms ease;
    }
    .switch input:checked + .slider {
      background: var(--primary, #2563eb);
    }
    .switch input:checked + .slider::before {
      transform: translateX(16px);
    }
    select, button {
      font: inherit;
      color: inherit;
    }
    select, .input {
      width: 100%;
      padding: 6px 8px;
      border-radius: 7px;
      border: 1px solid var(--border, rgba(127,127,127,0.28));
      background: var(--background, transparent);
      color: inherit;
      font: inherit;
    }
    .efforts {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .pill {
      padding: 4px 9px;
      border-radius: 6px;
      border: 1px solid var(--border, rgba(127,127,127,0.28));
      background: transparent;
      cursor: pointer;
      font-size: 12px;
    }
    .pill.active {
      border-color: var(--primary, #2563eb);
      background: color-mix(in srgb, var(--primary, #2563eb) 14%, transparent);
      font-weight: 500;
    }
    .btn {
      padding: 5px 10px;
      border-radius: 7px;
      border: 1px solid var(--border, rgba(127,127,127,0.28));
      background: transparent;
      cursor: pointer;
      font-size: 12px;
    }
    .btn:hover {
      background: rgba(127,127,127,0.1);
    }
    .btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .btn-primary {
      border-color: var(--primary, #2563eb);
      background: var(--primary, #2563eb);
      color: #ffffff;
    }
    .btn-primary:hover {
      opacity: 0.9;
      background: var(--primary, #2563eb);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .kv-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .kv {
      padding: 8px;
      border-radius: 8px;
      border: 1px solid var(--border, rgba(127,127,127,0.16));
    }
    .kv-k {
      font-size: 11px;
      color: var(--muted-foreground, #6b7280);
    }
    .kv-v {
      font-size: 12.5px;
      font-weight: 500;
      margin-top: 2px;
      word-break: break-all;
    }
    .kv-sub {
      font-size: 11px;
      color: var(--muted-foreground, #6b7280);
      margin-top: 2px;
    }
    .usage-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .usage-item {
      padding: 7px 8px;
      border-radius: 8px;
      border: 1px solid var(--border, rgba(127,127,127,0.16));
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .usage-item-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      font-weight: 500;
    }
    .usage-item-meta {
      font-size: 11px;
      color: var(--muted-foreground, #6b7280);
    }
    .seg-group {
      display: inline-flex;
      gap: 4px;
    }
    .kbd {
      display: inline-block;
      padding: 1px 5px;
      border-radius: 4px;
      border: 1px solid var(--border, rgba(127,127,127,0.32));
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
    }
    .code {
      padding: 8px;
      border-radius: 7px;
      background: rgba(127,127,127,0.1);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      word-break: break-all;
    }
    .warn-card {
      border-color: rgba(245, 158, 11, 0.45);
    }
    .toast {
      font-size: 12px;
      color: var(--muted-foreground, #6b7280);
      min-height: 18px;
    }
  </style>
</head>
<body>
  <div class="stack">
    <div class="header">
      <div class="title">
        <span>下一句预测</span>
        <span class="version">v${safeVersion}</span>
      </div>
      <span class="badge"><span id="status-dot" class="dot"></span><span id="status-text">检查中…</span></span>
    </div>

    <div id="cdp-warning" class="card warn-card" hidden>
      <div class="label">未检测到本地调试端口</div>
      <div class="desc">输入框 Ghost Text 需要 Antigravity 开启本地调试端口（DevToolsActivePort）。可直接点击下方按钮带参数重启 Antigravity，或手动复制命令启动：</div>
      <div id="launch-cmd" class="code"></div>
      <div class="actions">
        <button id="btn-relaunch" class="btn btn-primary" type="button">立即带调试端口重启</button>
        <button id="btn-copy-cmd" class="btn" type="button">复制启动命令</button>
      </div>
    </div>

    <div id="agy-warning" class="card warn-card" hidden>
      <div class="label">未检测到 agy CLI</div>
      <div class="desc">预测引擎依赖本地 <code>agy</code> 命令行工具（~/.local/bin/agy 或 PATH），安装并登录 Antigravity CLI 后即可自动恢复。</div>
    </div>

    <div class="card">
      <div class="row">
        <div>
          <div class="label">启用输入框下一句预测</div>
          <div class="desc">回复结束后在空输入框显示 Ghost Text，首次预测时按需启动后台进程，关闭后立即停止</div>
        </div>
        <label class="switch">
          <input id="sw-enabled" type="checkbox" checked />
          <span class="slider"></span>
        </label>
      </div>
      <div class="row">
        <div>
          <div class="label">冷启动自动开启调试端口</div>
          <div id="auto-relaunch-desc" class="desc">直接打开原版客户端且无调试端口时，在冷启动窗口内自动带参重启一次（内置防循环与活跃会话保护）</div>
        </div>
        <label class="switch">
          <input id="sw-auto-relaunch" type="checkbox" checked />
          <span class="slider"></span>
        </label>
      </div>
      <div class="row">
        <div>
          <div class="label">对话上下文模式</div>
          <div id="context-mode-desc" class="desc">精简模式保留头尾要点并折叠超长代码块，显著节省长对话 Token</div>
        </div>
        <div class="seg-group">
          <button id="btn-ctx-compact" class="btn btn-primary" type="button">精简</button>
          <button id="btn-ctx-full" class="btn" type="button">完整</button>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="row">
        <div class="label">推理后端与预测模型</div>
        <div class="seg-group">
          <button id="btn-provider-agy" class="btn btn-primary" type="button">agy CLI</button>
          <button id="btn-provider-local" class="btn" type="button">本地 LLM</button>
        </div>
      </div>

      <div id="agy-model-box" class="stack">
        <div class="row">
          <div class="desc">通过本机 agy CLI 账号额度推理</div>
          <button id="btn-refresh-models" class="btn" type="button">刷新列表</button>
        </div>
        <select id="sel-family" aria-label="模型系列"></select>
        <div id="effort-wrap" class="efforts" hidden></div>
        <div class="desc">推荐 <strong>Gemini Hydrogen (Low)</strong> 或 <strong>Gemini Helium (Low)</strong>，响应快、开销低。</div>
      </div>

      <div id="local-model-box" class="stack" hidden>
        <div class="desc">兼容 Splash（18800）、Ollama（11434）、LM Studio（1234）等 OpenAI 兼容端点，零 Antigravity 额度消耗。</div>
        <input id="inp-local-url" class="input" type="text" placeholder="http://127.0.0.1:18800/v1" aria-label="本地 LLM 地址" />
        <div class="actions">
          <button id="btn-preset-splash" class="btn" type="button">Splash</button>
          <button id="btn-preset-ollama" class="btn" type="button">Ollama</button>
          <button id="btn-preset-lmstudio" class="btn" type="button">LM Studio</button>
          <button id="btn-test-local" class="btn btn-primary" type="button">保存并测试连接</button>
        </div>
        <select id="sel-local-model" aria-label="本地模型">
          <option value="">自动（使用首个已加载模型）</option>
        </select>
        <div class="row">
          <div>
            <div class="label">本地不可用时回退到 agy CLI</div>
            <div class="desc">本地服务未启动或超时时自动改用 agy CLI 兜底</div>
          </div>
          <label class="switch">
            <input id="sw-local-fallback" type="checkbox" />
            <span class="slider"></span>
          </label>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="row">
        <div class="label">运行状态</div>
        <div class="seg-group">
          <button id="btn-clear-cache" class="btn" type="button">清空缓存</button>
          <button id="btn-clean-cli" class="btn" type="button">清理 CLI 记录</button>
        </div>
      </div>
      <div class="kv-grid">
        <div class="kv">
          <div class="kv-k">已挂载窗口</div>
          <div id="kv-windows" class="kv-v">0</div>
        </div>
        <div class="kv">
          <div class="kv-k">后台进程</div>
          <div id="kv-worker" class="kv-v">-</div>
        </div>
        <div class="kv">
          <div class="kv-k">当前模型</div>
          <div id="kv-model" class="kv-v">-</div>
        </div>
        <div class="kv">
          <div class="kv-k">轮次 / 缓存</div>
          <div id="kv-stats" class="kv-v">0 / 0</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="row">
        <div>
          <div class="label">Token 消耗</div>
          <div id="usage-subtitle" class="desc">按本地预测统计（含已导入历史基线）</div>
        </div>
        <div class="seg-group">
          <button id="btn-usage-today" class="btn" type="button">今日</button>
          <button id="btn-usage-total" class="btn btn-primary" type="button">累计</button>
          <button id="btn-reset-usage" class="btn" type="button">清空</button>
        </div>
      </div>
      <div class="kv-grid">
        <div class="kv">
          <div class="kv-k">预测轮次</div>
          <div id="usage-turns" class="kv-v">0</div>
          <div id="usage-warmups" class="kv-sub">含预热 0 次</div>
        </div>
        <div class="kv">
          <div class="kv-k">新输入 Tokens</div>
          <div id="usage-input" class="kv-v">0</div>
          <div id="usage-avg-input" class="kv-sub">单轮均值 0</div>
        </div>
        <div class="kv">
          <div class="kv-k">缓存读取 / 命中率</div>
          <div id="usage-cache" class="kv-v">0</div>
          <div id="usage-hit-rate" class="kv-sub">命中率 0%</div>
        </div>
        <div class="kv">
          <div class="kv-k">输出 Tokens</div>
          <div id="usage-output" class="kv-v">0</div>
          <div id="usage-avg-output" class="kv-sub">单轮均值 0</div>
        </div>
      </div>
      <div id="usage-models" class="usage-list"></div>
    </div>

    <div class="card">
      <div class="label">快捷键说明</div>
      <div class="desc">
        <span class="kbd">Tab</span> 或 <span class="kbd">→</span> 或点击 <span class="kbd">Tab</span> 徽章填入建议；<span class="kbd">Esc</span> 或直接打字隐藏。新回复完成自动预测，翻看历史会话仅在点击/聚焦空输入框时按需触发，支持主对话、分屏、旁路提问与子智能体独立隔离。
      </div>
    </div>

    <div id="toast" class="toast"></div>
  </div>

  <script>
    (() => {
      const launchCmd = ${safeCmd};
      const params = new URLSearchParams(location.search);
      const token = params.get('token') || '';
      const headers = token ? { 'x-sidecar-token': token } : {};

      const statusDot = document.getElementById('status-dot');
      const statusText = document.getElementById('status-text');
      const cdpWarn = document.getElementById('cdp-warning');
      const agyWarn = document.getElementById('agy-warning');
      const launchCmdEl = document.getElementById('launch-cmd');
      const btnRelaunch = document.getElementById('btn-relaunch');
      const btnCopyCmd = document.getElementById('btn-copy-cmd');
      const swEnabled = document.getElementById('sw-enabled');
      const swAutoRelaunch = document.getElementById('sw-auto-relaunch');
      const autoRelaunchDesc = document.getElementById('auto-relaunch-desc');
      const btnCtxCompact = document.getElementById('btn-ctx-compact');
      const btnCtxFull = document.getElementById('btn-ctx-full');
      const contextModeDesc = document.getElementById('context-mode-desc');
      const btnProviderAgy = document.getElementById('btn-provider-agy');
      const btnProviderLocal = document.getElementById('btn-provider-local');
      const agyModelBox = document.getElementById('agy-model-box');
      const localModelBox = document.getElementById('local-model-box');
      const inpLocalUrl = document.getElementById('inp-local-url');
      const btnPresetSplash = document.getElementById('btn-preset-splash');
      const btnPresetOllama = document.getElementById('btn-preset-ollama');
      const btnPresetLmStudio = document.getElementById('btn-preset-lmstudio');
      const btnTestLocal = document.getElementById('btn-test-local');
      const selLocalModel = document.getElementById('sel-local-model');
      const swLocalFallback = document.getElementById('sw-local-fallback');
      const selFamily = document.getElementById('sel-family');
      const effortWrap = document.getElementById('effort-wrap');
      const btnRefreshModels = document.getElementById('btn-refresh-models');
      const btnClearCache = document.getElementById('btn-clear-cache');
      const btnCleanCli = document.getElementById('btn-clean-cli');
      const kvWindows = document.getElementById('kv-windows');
      const kvWorker = document.getElementById('kv-worker');
      const kvModel = document.getElementById('kv-model');
      const kvStats = document.getElementById('kv-stats');
      const usageSubtitle = document.getElementById('usage-subtitle');
      const btnUsageToday = document.getElementById('btn-usage-today');
      const btnUsageTotal = document.getElementById('btn-usage-total');
      const btnResetUsage = document.getElementById('btn-reset-usage');
      const usageTurns = document.getElementById('usage-turns');
      const usageWarmups = document.getElementById('usage-warmups');
      const usageInput = document.getElementById('usage-input');
      const usageAvgInput = document.getElementById('usage-avg-input');
      const usageCache = document.getElementById('usage-cache');
      const usageHitRate = document.getElementById('usage-hit-rate');
      const usageOutput = document.getElementById('usage-output');
      const usageAvgOutput = document.getElementById('usage-avg-output');
      const usageModels = document.getElementById('usage-models');
      const toastEl = document.getElementById('toast');

      launchCmdEl.textContent = launchCmd;

      let families = ${defaultFamiliesJson};
      let currentModel = 'gemini-4-hydrogen-low';
      let currentProvider = 'agy';
      let currentLocalBaseUrl = 'http://127.0.0.1:18800/v1';
      let currentLocalModel = '';
      let localModels = [];
      let localModelsBootstrapped = false;
      let currentContextMode = 'compact';
      let usageScope = 'total';
      let lastUsageData = null;
      let toastTimer = null;
      renderModelSelector();

      function formatTokens(n) {
        const num = Number(n) || 0;
        if (num >= 1_000_000) return (num / 1_000_000).toFixed(2) + 'M';
        if (num >= 1_000) return (num / 1_000).toFixed(1) + 'K';
        return String(Math.round(num));
      }

      function renderProvider(provider) {
        currentProvider = provider === 'local' ? 'local' : 'agy';
        btnProviderAgy.className = 'btn' + (currentProvider === 'agy' ? ' btn-primary' : '');
        btnProviderLocal.className = 'btn' + (currentProvider === 'local' ? ' btn-primary' : '');
        agyModelBox.hidden = currentProvider !== 'agy';
        localModelBox.hidden = currentProvider !== 'local';
      }

      function renderLocalModels(list) {
        if (Array.isArray(list)) localModels = list;
        selLocalModel.innerHTML = '';
        const autoOpt = document.createElement('option');
        autoOpt.value = '';
        autoOpt.textContent = localModels.length > 0
          ? '自动（当前：' + localModels[0].id + '）'
          : '自动（使用首个已加载模型）';
        selLocalModel.appendChild(autoOpt);
        const ids = new Set();
        for (const item of localModels) {
          if (!item || !item.id || ids.has(item.id)) continue;
          ids.add(item.id);
          const opt = document.createElement('option');
          opt.value = item.id;
          opt.textContent = item.id;
          selLocalModel.appendChild(opt);
        }
        if (currentLocalModel && !ids.has(currentLocalModel)) {
          const customOpt = document.createElement('option');
          customOpt.value = currentLocalModel;
          customOpt.textContent = currentLocalModel + '（已保存）';
          selLocalModel.appendChild(customOpt);
        }
        selLocalModel.value = currentLocalModel || '';
      }

      async function saveProvider(provider) {
        const next = provider === 'local' ? 'local' : 'agy';
        if (next === currentProvider) return;
        renderProvider(next);
        try {
          await api('/api/settings', {
            method: 'POST',
            body: JSON.stringify({ provider: next })
          });
          showToast(next === 'local' ? '已切换为本地 LLM 推理' : '已切换为 agy CLI 推理');
          if (next === 'local') {
            void loadLocalModels(false);
          } else {
            void loadModels(false);
          }
          void refreshStatus();
        } catch (err) {
          showToast('切换失败：' + err.message);
        }
      }

      async function loadLocalModels(showResultToast = false) {
        try {
          const data = await api('/api/local/test', {
            method: 'POST',
            body: JSON.stringify({ baseUrl: inpLocalUrl.value.trim() || currentLocalBaseUrl })
          });
          if (data.ok) {
            renderLocalModels(data.models || []);
            if (showResultToast) {
              const first = (data.models && data.models[0] && data.models[0].id) || '无已加载模型';
              showToast('连接成功（' + data.baseUrl + '，模型：' + first + '）');
            }
          } else if (showResultToast) {
            showToast('连接失败：' + (data.error || '请检查本地服务是否已启动'));
          }
        } catch (err) {
          if (showResultToast) showToast('测试失败：' + err.message);
        }
      }

      function renderContextMode(mode) {
        currentContextMode = mode === 'full' ? 'full' : 'compact';
        btnCtxCompact.className = 'btn' + (currentContextMode === 'compact' ? ' btn-primary' : '');
        btnCtxFull.className = 'btn' + (currentContextMode === 'full' ? ' btn-primary' : '');
        contextModeDesc.textContent =
          currentContextMode === 'compact'
            ? '精简模式保留头尾要点并折叠超长代码块，显著节省长对话 Token'
            : '完整模式发送最近两轮原文不截断，长对话或大段代码下消耗更高';
      }

      async function saveContextMode(mode) {
        const next = mode === 'full' ? 'full' : 'compact';
        if (next === currentContextMode) return;
        renderContextMode(next);
        try {
          await api('/api/settings', {
            method: 'POST',
            body: JSON.stringify({ contextMode: next })
          });
          showToast(next === 'compact' ? '已切换为精简上下文（省 Token）' : '已切换为完整上下文（不截断）');
          void refreshStatus();
        } catch (err) {
          showToast('保存失败：' + err.message);
        }
      }

      function renderUsage(u) {
        lastUsageData = u || null;
        btnUsageToday.className = 'btn' + (usageScope === 'today' ? ' btn-primary' : '');
        btnUsageTotal.className = 'btn' + (usageScope === 'total' ? ' btn-primary' : '');
        const bucket = (u && (usageScope === 'today' ? u.today : u.total)) || {};
        usageSubtitle.textContent =
          usageScope === 'today'
            ? '今日统计（' + ((u && u.todayDate) || '-') + '）'
            : (u && u.importedFromCli ? '累计统计（含 CLI 历史基线）' : '累计统计');
        usageTurns.textContent = String(bucket.turns || 0);
        usageWarmups.textContent = '含预热 ' + (bucket.warmups || 0) + ' 次';
        usageInput.textContent = formatTokens(bucket.inputTokens || 0);
        usageAvgInput.textContent = '单轮均值 ' + formatTokens(bucket.avgInputPerTurn || 0);
        usageCache.textContent = formatTokens(bucket.cacheReadTokens || 0);
        usageHitRate.textContent = '命中率 ' + (bucket.cacheHitRate || 0) + '%';
        usageOutput.textContent = formatTokens(bucket.outputTokens || 0);
        usageAvgOutput.textContent = '单轮均值 ' + formatTokens(bucket.avgOutputPerTurn || 0);

        usageModels.innerHTML = '';
        const rawList = usageScope === 'today' ? (u && u.todayModels) : (u && u.models);
        const list = Array.isArray(rawList) ? rawList : [];
        if (list.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'desc';
          empty.textContent = usageScope === 'today' ? '今日暂无按模型统计记录' : '暂无按模型统计记录';
          usageModels.appendChild(empty);
          return;
        }
        for (const item of list) {
          const row = document.createElement('div');
          row.className = 'usage-item';
          const head = document.createElement('div');
          head.className = 'usage-item-head';
          const nameEl = document.createElement('span');
          nameEl.textContent = item.model || 'unknown';
          const turnsEl = document.createElement('span');
          turnsEl.textContent = (item.turns || 0) + ' 轮';
          head.appendChild(nameEl);
          head.appendChild(turnsEl);
          const meta = document.createElement('div');
          meta.className = 'usage-item-meta';
          meta.textContent =
            '新输入 ' + formatTokens(item.inputTokens || 0) +
            ' (均 ' + formatTokens(item.avgInputPerTurn || 0) + ')' +
            ' · 缓存 ' + formatTokens(item.cacheReadTokens || 0) +
            ' (' + (item.cacheHitRate || 0) + '%)' +
            ' · 输出 ' + formatTokens(item.outputTokens || 0) +
            ' (均 ' + formatTokens(item.avgOutputPerTurn || 0) + ')';
          row.appendChild(head);
          row.appendChild(meta);
          usageModels.appendChild(row);
        }
      }

      function showToast(msg) {
        toastEl.textContent = msg || '';
        if (toastTimer) clearTimeout(toastTimer);
        if (msg) {
          toastTimer = setTimeout(() => { toastEl.textContent = ''; }, 2600);
        }
      }

      async function api(path, opts = {}) {
        const res = await fetch(path, {
          ...opts,
          headers: {
            'Content-Type': 'application/json',
            ...headers,
            ...(opts.headers || {})
          }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || '请求失败');
        return data;
      }

      function findFamilyForModel(modelId) {
        for (const fam of families) {
          if (fam.singleId && fam.singleId === modelId) return fam;
          if (Array.isArray(fam.efforts) && fam.efforts.some((e) => e.id === modelId)) return fam;
        }
        return families[0] || null;
      }

      function renderModelSelector() {
        selFamily.innerHTML = '';
        for (const fam of families) {
          const opt = document.createElement('option');
          opt.value = fam.key;
          opt.textContent = fam.recommended ? fam.name + '（推荐）' : fam.name;
          selFamily.appendChild(opt);
        }
        const activeFam = findFamilyForModel(currentModel);
        if (!activeFam) {
          effortWrap.hidden = true;
          return;
        }
        selFamily.value = activeFam.key;
        renderEfforts(activeFam);
      }

      function renderEfforts(fam) {
        effortWrap.innerHTML = '';
        if (!fam || !Array.isArray(fam.efforts) || fam.efforts.length === 0) {
          effortWrap.hidden = true;
          return;
        }
        effortWrap.hidden = false;
        for (const eff of fam.efforts) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'pill' + (eff.id === currentModel ? ' active' : '');
          btn.textContent = eff.label;
          btn.addEventListener('click', () => saveModel(eff.id));
          effortWrap.appendChild(btn);
        }
      }

      async function saveModel(modelId) {
        if (!modelId || modelId === currentModel) return;
        currentModel = modelId;
        renderModelSelector();
        try {
          await api('/api/settings', {
            method: 'POST',
            body: JSON.stringify({ model: modelId })
          });
          showToast('已切换模型：' + modelId);
          void refreshStatus();
        } catch (err) {
          showToast('切换失败：' + err.message);
        }
      }

      selFamily.addEventListener('change', () => {
        const fam = families.find((f) => f.key === selFamily.value);
        if (!fam) return;
        if (fam.singleId) {
          void saveModel(fam.singleId);
          return;
        }
        const def =
          fam.efforts.find((e) => e.label === fam.defaultEffort) ||
          fam.efforts[0];
        if (def) void saveModel(def.id);
      });

      swEnabled.addEventListener('change', async () => {
        const next = Boolean(swEnabled.checked);
        try {
          await api('/api/settings', {
            method: 'POST',
            body: JSON.stringify({ enabled: next })
          });
          showToast(next ? '已开启下一句预测' : '已暂停下一句预测');
          void refreshStatus();
        } catch (err) {
          swEnabled.checked = !next;
          showToast('保存失败：' + err.message);
        }
      });

      swAutoRelaunch.addEventListener('change', async () => {
        const next = Boolean(swAutoRelaunch.checked);
        try {
          await api('/api/settings', {
            method: 'POST',
            body: JSON.stringify({ autoRelaunch: next })
          });
          showToast(next ? '已开启冷启动自动补参重启' : '已关闭冷启动自动重启');
          void refreshStatus();
        } catch (err) {
          swAutoRelaunch.checked = !next;
          showToast('保存失败：' + err.message);
        }
      });

      btnRelaunch.addEventListener('click', async () => {
        btnRelaunch.disabled = true;
        btnRelaunch.textContent = '正在重启 Antigravity…';
        try {
          const res = await api('/api/relaunch', { method: 'POST', body: '{}' });
          if (res.scheduled) {
            showToast('已触发后台重启，Antigravity 即将带调试端口重新打开…');
          } else {
            showToast('未能自动重启（' + (res.reason || 'unknown') + '），请复制上方命令手动启动');
            btnRelaunch.disabled = false;
            btnRelaunch.textContent = '立即带调试端口重启';
          }
        } catch (err) {
          showToast('重启失败：' + err.message);
          btnRelaunch.disabled = false;
          btnRelaunch.textContent = '立即带调试端口重启';
        }
      });

      btnRefreshModels.addEventListener('click', async () => {
        btnRefreshModels.disabled = true;
        try {
          await loadModels(true);
          showToast('模型列表已刷新');
        } catch (err) {
          showToast('刷新失败：' + err.message);
        } finally {
          btnRefreshModels.disabled = false;
        }
      });

      btnClearCache.addEventListener('click', async () => {
        try {
          await api('/api/cache/clear', { method: 'POST', body: '{}' });
          showToast('预测缓存已清空');
          void refreshStatus();
        } catch (err) {
          showToast('操作失败：' + err.message);
        }
      });

      btnCleanCli.addEventListener('click', async () => {
        btnCleanCli.disabled = true;
        try {
          const res = await api('/api/cli/clean', { method: 'POST', body: '{}' });
          const count = Number(res.cleanedCount || 0);
          const mb = ((Number(res.freedBytes || 0)) / (1024 * 1024)).toFixed(2);
          showToast(
            count > 0
              ? '已清理 ' + count + ' 个预测器 CLI 记录（释放 ' + mb + ' MB）'
              : '暂无可清理的旧预测器 CLI 记录'
          );
        } catch (err) {
          showToast('清理失败：' + err.message);
        } finally {
          btnCleanCli.disabled = false;
        }
      });

      btnProviderAgy.addEventListener('click', () => {
        void saveProvider('agy');
      });

      btnProviderLocal.addEventListener('click', () => {
        void saveProvider('local');
      });

      btnPresetSplash.addEventListener('click', () => {
        inpLocalUrl.value = 'http://127.0.0.1:18800/v1';
      });

      btnPresetOllama.addEventListener('click', () => {
        inpLocalUrl.value = 'http://127.0.0.1:11434/v1';
      });

      btnPresetLmStudio.addEventListener('click', () => {
        inpLocalUrl.value = 'http://127.0.0.1:1234/v1';
      });

      btnTestLocal.addEventListener('click', async () => {
        btnTestLocal.disabled = true;
        const url = inpLocalUrl.value.trim() || 'http://127.0.0.1:18800/v1';
        try {
          await api('/api/settings', {
            method: 'POST',
            body: JSON.stringify({ localBaseUrl: url })
          });
          currentLocalBaseUrl = url;
          await loadLocalModels(true);
          void refreshStatus();
        } catch (err) {
          showToast('保存失败：' + err.message);
        } finally {
          btnTestLocal.disabled = false;
        }
      });

      selLocalModel.addEventListener('change', async () => {
        const nextModel = selLocalModel.value || '';
        currentLocalModel = nextModel;
        try {
          await api('/api/settings', {
            method: 'POST',
            body: JSON.stringify({ localModel: nextModel })
          });
          showToast(nextModel ? '已切换本地模型：' + nextModel : '已切换为自动选择本地模型');
          void refreshStatus();
        } catch (err) {
          showToast('保存失败：' + err.message);
        }
      });

      swLocalFallback.addEventListener('change', async () => {
        const next = Boolean(swLocalFallback.checked);
        try {
          await api('/api/settings', {
            method: 'POST',
            body: JSON.stringify({ localFallbackToAgy: next })
          });
          showToast(next ? '已开启本地不可用时回退 agy CLI' : '已关闭自动回退');
        } catch (err) {
          swLocalFallback.checked = !next;
          showToast('保存失败：' + err.message);
        }
      });

      btnCtxCompact.addEventListener('click', () => {
        void saveContextMode('compact');
      });

      btnCtxFull.addEventListener('click', () => {
        void saveContextMode('full');
      });

      btnUsageToday.addEventListener('click', () => {
        usageScope = 'today';
        renderUsage(lastUsageData);
      });

      btnUsageTotal.addEventListener('click', () => {
        usageScope = 'total';
        renderUsage(lastUsageData);
      });

      btnResetUsage.addEventListener('click', async () => {
        try {
          const res = await api('/api/usage/reset', { method: 'POST', body: '{}' });
          renderUsage(res.usage || null);
          showToast('消耗统计已清空');
        } catch (err) {
          showToast('清空失败：' + err.message);
        }
      });

      btnCopyCmd.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(launchCmd);
          showToast('已复制启动命令');
        } catch {
          showToast('复制失败，请手动复制上方命令');
        }
      });

      async function loadModels(force = false) {
        const data = await api('/api/models?provider=agy' + (force ? '&force=1' : ''));
        if (Array.isArray(data.families) && data.families.length > 0) {
          families = data.families;
          renderModelSelector();
        }
      }

      async function refreshStatus() {
        try {
          const data = await api('/api/status');
          const enabled = data.settings?.enabled !== false;
          const autoRelaunch = data.settings?.autoRelaunch !== false;
          const provider = data.settings?.provider === 'local' ? 'local' : 'agy';
          const model = data.settings?.model || currentModel;
          const contextMode = data.settings?.contextMode || 'compact';
          const localBaseUrl = data.settings?.localBaseUrl || currentLocalBaseUrl;
          const localModel = data.settings?.localModel || '';
          swEnabled.checked = enabled;
          swAutoRelaunch.checked = autoRelaunch;
          swLocalFallback.checked = Boolean(data.settings?.localFallbackToAgy);
          renderProvider(provider);
          renderContextMode(contextMode);
          if (document.activeElement !== inpLocalUrl) {
            inpLocalUrl.value = localBaseUrl;
          }
          currentLocalBaseUrl = localBaseUrl;
          if (provider === 'local' && !localModelsBootstrapped) {
            localModelsBootstrapped = true;
            void loadLocalModels(false);
          }
          if (localModel !== currentLocalModel) {
            currentLocalModel = localModel;
            renderLocalModels();
          }
          if (data.launcher?.powertoolsInstalled) {
            autoRelaunchDesc.textContent = '已检测到 Agy Powertools，冷启动重启会自动避让以防冲突；如需独立使用时仍可自动生效';
          } else {
            autoRelaunchDesc.textContent = '直接打开原版客户端且无调试端口时，在冷启动窗口内自动带参重启一次（内置防循环与活跃会话保护）';
          }
          if (model !== currentModel) {
            currentModel = model;
            if (families.length > 0) renderModelSelector();
          }

          const cdp = data.cdp || {};
          const eng = data.engine || {};
          cdpWarn.hidden = Boolean(cdp.connected || cdp.debugPort);
          agyWarn.hidden = provider === 'local' || eng.available !== false;

          kvWindows.textContent = String(cdp.windowCount || 0);
          kvModel.textContent = eng.activeModel || (provider === 'local' ? (localModel || 'auto') : model);
          kvStats.textContent = (eng.turns || 0) + ' / ' + (eng.cacheSize || 0);
          if (data.usage) renderUsage(data.usage);

          if (!enabled) {
            statusDot.className = 'dot';
            statusText.textContent = '已暂停';
            kvWorker.textContent = '已停止';
          } else if (provider === 'local') {
            if (!cdp.connected) {
              statusDot.className = 'dot warn';
              statusText.textContent = cdp.debugPort ? '正在连接窗口…' : '等待调试端口';
              kvWorker.textContent = '本地 LLM';
            } else if (eng.localLastOk === false) {
              statusDot.className = 'dot err';
              statusText.textContent = '本地 LLM 未连接';
              kvWorker.textContent = eng.localLastError || '连接失败';
            } else {
              statusDot.className = 'dot ok';
              statusText.textContent = '本地 LLM 就绪';
              kvWorker.textContent = '直连 HTTP（0 额度）';
            }
          } else if (eng.available === false) {
            statusDot.className = 'dot err';
            statusText.textContent = '缺少 agy';
            kvWorker.textContent = '不可用';
          } else if (!cdp.connected) {
            statusDot.className = 'dot warn';
            statusText.textContent = cdp.debugPort ? '正在连接窗口…' : '等待调试端口';
            kvWorker.textContent = eng.running ? '运行中' : '待机';
          } else if (eng.warmed) {
            statusDot.className = 'dot ok';
            statusText.textContent = '运行正常';
            kvWorker.textContent = '已就绪（5m 空闲回收）';
          } else if (eng.running || eng.starting) {
            statusDot.className = 'dot warn';
            statusText.textContent = '启动中';
            kvWorker.textContent = '正在启动…';
          } else {
            statusDot.className = 'dot ok';
            statusText.textContent = '已连接待机';
            kvWorker.textContent = '按需启动';
          }
        } catch {}
      }

      void loadModels(false);
      void refreshStatus();
      setInterval(() => {
        if (!document.hidden) void refreshStatus();
      }, 3000);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) void refreshStatus();
      });
    })();
  </script>
</body>
</html>`;
}

export function startSidecarWebUi({
  port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0),
  token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '',
  version = '1.2.2',
  getStatus,
  onListModels,
  onTestLocalLlm,
  onSetSettings,
  onClearCache,
  onCleanCliHistory,
  onResetUsage,
  onRelaunch,
  env = process.env
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve(async () => {});
  }
  const preloadJs = findPreloadJs(env);
  const authorized = (req, url) => {
    if (url.pathname === '/preload.js') return true;
    if (!token) return true;
    return (req.headers['x-sidecar-token'] || url.searchParams.get('token')) === token;
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (req.method !== 'GET' && !authorized(req, url)) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(preloadJs);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderAuxPaneHtml({ version }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/status') {
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      const status = (await getStatus?.()) || {};
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ version, ...status }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/models') {
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      try {
        const force = url.searchParams.get('force') === '1';
        const provider = url.searchParams.get('provider') || '';
        const data = (await onListModels?.({ force, provider })) || { available: false, families: [] };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/settings') {
      try {
        const body = await readJsonBody(req);
        const patch = {};
        if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
        if (typeof body.provider === 'string' && body.provider.trim()) patch.provider = body.provider.trim();
        if (typeof body.autoRelaunch === 'boolean') patch.autoRelaunch = body.autoRelaunch;
        if (typeof body.model === 'string' && body.model.trim()) patch.model = body.model.trim();
        if (typeof body.localBaseUrl === 'string' && body.localBaseUrl.trim()) patch.localBaseUrl = body.localBaseUrl.trim();
        if (typeof body.localModel === 'string') patch.localModel = body.localModel.trim();
        if (typeof body.localFallbackToAgy === 'boolean') patch.localFallbackToAgy = body.localFallbackToAgy;
        if (typeof body.contextMode === 'string' && body.contextMode.trim()) patch.contextMode = body.contextMode.trim();
        const saved = await onSetSettings?.(patch);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, settings: saved }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/local/test') {
      try {
        const body = await readJsonBody(req);
        const result = (await onTestLocalLlm?.({ baseUrl: body.baseUrl || '' })) || { ok: false, models: [], error: 'unavailable' };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/relaunch') {
      try {
        const result = (await onRelaunch?.()) || { scheduled: false, reason: 'unavailable' };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: Boolean(result.scheduled), ...result }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/cache/clear') {
      try {
        await onClearCache?.();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/cli/clean') {
      try {
        const result = (await onCleanCliHistory?.()) || { cleanedCount: 0, freedBytes: 0, keptCount: 0 };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...result }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/usage/reset') {
      try {
        const usage = await onResetUsage?.();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, usage }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve(
        () =>
          new Promise((done) => {
            server.close(() => done());
          })
      );
    });
  });
}
