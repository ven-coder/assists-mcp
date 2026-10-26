# 更新日志

面向接入 Assists MCP 的开发者与运营：记录 MCP Server 的能力与排障体验变化。
用户可见的生态级汇总另见 `assistsx-platform`「待发布」。

## 待发布

- **修复**：云端中继同时返回通用 `message` 和具体 `error` 时，MCP 错误曾只展示通用文案；现在合并展示两者，并保留服务端错误码

## 0.8.5（2026-10-26）· 已发布

- **新增**：`get_running_plugin` / `stop_plugin` 工具；`run_plugin` 返回启动状态，并在新插件启动前请求手机端切换 AssistsX 到前台插件列表

## 0.8.4（2026-09-17）· 已发布

- **移除**：删除 `auth_logout`、`scan_devices`、`connect_device`、`disconnect_device` 4 个 MCP 工具，简化工具列表与 Agent 上下文
- **优化**：清理相关工具引用与文档提示，设备激活由手机端或管理后台统一管理

## 0.8.3（2026-09-14）· 已发布

- **修复**：`ocr_screen_texts` / `find_text_position` 工具始终返回空结果（`{"ok":true}` 无文字数据）——JS 代码使用 IIFE `(async function(){...})()` 模式，设备端 Runner 以 `new AsyncFunction(code)` 执行时外层无 `return`，IIFE 返回值被丢弃；改为直接函数体 `return`（与 `execute_js` 约定一致）
- **修复**：OCR 工具 handler 解包逻辑——`result?.result ?? result` 在 `result.result` 为 null 时退回整个传输信封；改为校验业务字段（`payload.supported === false`、`payload.error`、`payload == null`）走 `errResult`
- **修复**：OCR 工具 `timeoutMs` 参数不生效——mlkit 方法签名只收 `options`，`timeout` 被当作第二位置参数忽略；改为放入 `options.timeout`

- **新增**：`ocr_screen_texts` / `find_text_position` 工具——设备端 ML Kit 中文 OCR 定位屏幕文字，无障碍树无稳定节点/文字时兜底
- **新增**：每次工具调用生成 `traceId`，随中继请求贯穿至手机端，实现端到端关联
- **新增**：本地 JSONL 诊断日志（`ASSISTS_MCP_LOG_DIR` 指定目录，单文件 20MB 轮转），排查「工具失败 / 超时 / 离线」无需 adb
- **新增**：`ASSISTS_MCP_VERBOSE=1` 记录工具调用的完整参数与结果（默认仅脱敏摘要）
- **新增**：`server_fetch` 失败（HTTP 状态 / 错误码 / 响应体）、HTTP 请求耗时与异常等关键事件写入诊断日志
- **新增**：文档与工具描述全面兼容多 MCP 客户端（Cursor / Claude Code / Codex / OpenCode）——README 补充各端接入命令与多端授权并存说明，服务器指令新增 OCR 软触发关键词
