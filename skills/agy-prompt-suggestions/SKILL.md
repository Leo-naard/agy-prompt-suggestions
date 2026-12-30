---
name: agy-prompt-suggestions
description: 管理 Antigravity「输入框下一句预测（Agy Prompt Suggestions）」独立插件：查看运行与 CDP 挂载状态、切换预测模型与思考强度、暂停或恢复预测、排查 agy CLI 或 DevToolsActivePort 问题。当用户提到下一句预测、Ghost Text 补全、切换预测模型或排查该插件故障时使用。
---

# Agy Prompt Suggestions 插件管理

本插件通过 Antigravity 原生 Sidecar（`sidecars/suggester/main.mjs`）连接本地 CDP 调试端口（`DevToolsActivePort`），在主对话、分屏、旁路提问与子智能体输入框中渲染 Ghost Text 下一句预测，并在首次预测时按需懒启动本地 `agy --mode plan --sandbox` 进程生成建议。

## 关键路径

- 插件目录：`~/.gemini/config/plugins/agy-prompt-suggestions/`
- 用户设置：`~/.gemini/antigravity/plugin_data/agy-prompt-suggestions/settings.json`
  ```json
  {
    "enabled": true,
    "provider": "agy",
    "model": "gemini-4-hydrogen-low",
    "localBaseUrl": "http://127.0.0.1:18800/v1",
    "localModel": "",
    "localFallbackToAgy": false,
    "contextMode": "compact",
    "autoRelaunch": true
  }
  ```
- 用量统计持久化：`~/.gemini/antigravity/plugin_data/agy-prompt-suggestions/usage.json`（按今日 / 累计 / 模型统计，含单轮均值与缓存命中率）
- 调试端口文件：
  - macOS：`~/Library/Application Support/Antigravity/DevToolsActivePort`
  - Linux：`${XDG_CONFIG_HOME:-~/.config}/Antigravity/DevToolsActivePort`
  - Windows：`%APPDATA%\Antigravity\DevToolsActivePort`

## 常用操作

### 1. 检查运行与前置环境状态

一次性检查 Node 版本、`agy` CLI、`DevToolsActivePort`、设置文件以及 Sidecar 进程：

```bash
node --version; which agy || ls -la "$HOME/.local/bin/agy"; cat "$HOME/Library/Application Support/Antigravity/DevToolsActivePort" 2>/dev/null || echo "NO_CDP_PORT"; cat "$HOME/.gemini/antigravity/plugin_data/agy-prompt-suggestions/settings.json" 2>/dev/null || echo "DEFAULT_SETTINGS"
```

### 2. 查看可选模型并切换推理后端 / 模型

1. **`agy CLI` 模式**（`"provider": "agy"`）：运行 `agy models` 查看当前账号可用的模型 ID（例如 `gemini-helium-low`、`gemini-4-hydrogen-low`），更新 `settings.json` 的 `"model"` 字段（或直接在右侧面板选择）。
2. **本地 OpenAI 兼容 LLM 模式**（`"provider": "local"`，零 Antigravity 额度消耗）：支持本机 Splash（默认 `http://127.0.0.1:18800/v1`，自动探测运行时端口）、Ollama（`11434`）与 LM Studio（`1234`）。`"localModel"` 留空时自动选用服务端首个已加载模型；可选开启 `"localFallbackToAgy": true` 在本地服务未启动时自动回退到 `agy CLI`。
3. **上下文模式**：`"contextMode"` 支持 `"compact"`（默认，保留头尾要点并折叠超长代码块）与 `"full"`（不截断）。Sidecar 会在 3 秒内自动检测配置变更生效。

### 3. 暂停或恢复预测

将 `~/.gemini/antigravity/plugin_data/agy-prompt-suggestions/settings.json` 中的 `"enabled"` 设为 `false`（暂停并立刻停止后台 `agy` 进程与 DOM 覆盖层）或 `true`（恢复）。若要彻底停用或卸载整个插件，请在自定义页面操作 `[Agy Prompt Suggestions](customization://agy-prompt-suggestions)`。

### 4. 故障排查

- **未出现 Ghost Text**：确认 `DevToolsActivePort` 存在且端口可访问 `http://127.0.0.1:<port>/json/list`；若未开启调试端口，提示用户使用 `open -a Antigravity --args --remote-debugging-port=0`（macOS）重启客户端，或启用已托管调试端口的插件。
- **后台预测无响应**：确认 `agy models` 可正常返回且当前账号已登录。
- **清理后台 CLI 落盘记录**：`agy CLI` 模式的预测进程会在 `~/.gemini/antigravity-cli` 记录历史会话，可在右侧面板点击「清理 CLI 记录」仅删除预测器产生的旧会话（不碰正常 CLI 对话，也不丢失 `usage.json` 统计）。
- **运行自检测试**：在插件目录运行 `npm run check && npm test`。
