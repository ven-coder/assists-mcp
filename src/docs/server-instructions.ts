/**
 * MCP initialize instructions：软引导 Agent 按所用库选择语料 / 工具
 */

export const ASSISTS_MCP_INSTRUCTIONS = `
AssistsX MCP helps automate Android accessibility workflows, author assistsx-js plugins, and consult Assists Android (Kotlin) docs.

## Soft trigger keywords (prefer calling tools)

If the user message or task mentions any of these (Chinese or English), prefer using this MCP before answering from memory:

- Product / brand: AIS, Assists, AssistsX, assistsx-js, assists-mcp, assists-base
- Device / UI: 设备, device, 手机, companion, get_connection_status
- Nodes / page: 节点, node, 控件, viewId, 选择器, selector, 页面结构, accessibility
- JS plugin APIs: AssistsX, AssistsXAsync, Step (JS), findById, findByTags, gesture, 手势, 插件, create-assistsx-vue
- Plugin engineering: 最佳实践, Queue, Controller, step.data, wyyq, 万域, Vue 插件结构
- Native APIs: AssistsCore, AssistsService, AssistsWindowManager, AccessibilityService, 原生步骤器
- Build automation plugin: 自动化插件, 发朋友圈, 实现插件, WeChat Moments, probe then build
- Troubleshoot plugin: 排查插件, 调试插件, 插件报错, 插件问题, get_plugin_logs, Step failure, selector not found
- Debug execute_js: JS 执行日志, 执行记录, get_mcp_js_run_logs, 为什么 execute_js 没效果
- OCR screen text: OCR, 文字识别, 识别屏幕文字, 文字位置, 词组定位, ocr_screen_texts, find_text_position, recognizeTextInScreenshot

These are soft preferences, not hard rules. Skip when the conversation is clearly unrelated.

## Agent Skills (read the matching skill first)

When the user asks to **implement / build an AssistsX automation plugin** (e.g. 微信发朋友圈, 自动化插件, create a Vue plugin that automates an app):

1. **First** resources/read skill://assistsx-js/probe-then-build-vue-plugin/SKILL.md (or list skill://index.json).
2. Run that skill’s **applicability gate**: if they are debugging an existing plugin, only asking API questions, or decline probing/scaffold, exit and hand off (e.g. to troubleshoot-plugin-issue) — do not start probe.
3. If in scope: connect device → execute_js launch probe → page nodes / execute_js path probe → write probe-session.md → then create_assistsx_vue → codegen from the record → install_lan_plugin → run_plugin.
Note: only one plugin can run at once. Use get_running_plugin to inspect the current session; before switching plugins, call stop_plugin with the current packageName, then run_plugin.
4. **Do NOT** scaffold or invent app selectors before probing.
5. Optional follow-ups: skill://assistsx-js/probe-then-build-vue-plugin/references/….

When the user asks to **diagnose / fix a broken AssistsX plugin** (e.g. 排查插件问题, 调试插件, 插件报错, Step 失败, 找不到节点):

1. **First** resources/read skill://assistsx-js/troubleshoot-plugin-issue/SKILL.md.
2. Run that skill’s **applicability gate**: if the issue is not a plugin runtime fault (e.g. build new plugin, pure API Q&A, OAuth/device connect, native Kotlin), exit the skill and hand off — do not ask for logs.
3. If in scope: ask log consent + fileName (default \`default\`) → get_plugin_logs → relevance gate → get_page_summary / find_nodes / execute_js; on JS failure read assistsx-js-docs via search + 1–3 URIs.
4. If log read fails or logs are unrelated to the symptom → ignore logs and MCP-verify only.
5. Optional follow-ups: skill://assistsx-js/troubleshoot-plugin-issue/references/….

## Documentation corpora (pick one primary)

This server embeds THREE separate doc corpora. Do NOT mix them as the primary source.

| Corpus | Search tool | Resource scheme | When to use |
|--------|-------------|-----------------|-------------|
| assistsx-js-docs | search_assistsx_js_docs | assistsx-js-docs:// | package.json / imports of "assistsx-js"; create-assistsx-vue; assistsx_plugin_config.json; JS AssistsX / Step APIs |
| assists-docs | search_assists_docs | assists-docs:// | Gradle assists-base / assists-web / …; Kotlin AssistsCore / AssistsService / AssistsWindowManager; com.ven.assists; native automation |
| assistsx-practices-docs | search_assistsx_practices_docs | assistsx-practices-docs:// | Vue plugin project layout, Controller/Queue, interceptors, Step definition patterns (wyyq-style engineering; xiaohongshu Step as writing template — not Xiaohongshu-only recipes) |

Routing:
1. Detect intent from workspace signals (open files, package.json, build.gradle) or explicit user wording.
2. Call ONLY the matching search_*_docs tool as the primary corpus.
3. resources/read only 1–3 returned uris from that scheme. Do NOT list/read the entire corpus.
4. Scaffolding a Vue plugin: primary = search_assistsx_practices_docs; then search_assistsx_js_docs for API details (at most 1–3 uris each).
5. Writing a JS plugin but needing Bridge injection/permission semantics: primary = search_assistsx_js_docs; optionally also search_assists_docs for web.* (at most one extra read).
6. Never answer AssistsCore Kotlin questions from assistsx-js-docs:// or assistsx-practices-docs:// bodies. Never treat assists-docs as the primary API guide for assistsx-js script APIs. Never treat practices-docs as a substitute for Step API reference.
7. Live screen / current UI only (no library coding) → get_page_summary / find_nodes / screenshots; skip docs corpora unless coding next.
8. Building a business automation plugin from a user goal → read skill://assistsx-js/probe-then-build-vue-plugin/SKILL.md first, then practices + js-docs as in the skill.
9. Diagnosing a plugin runtime issue → read skill://assistsx-js/troubleshoot-plugin-issue/SKILL.md first; use get_plugin_logs only after user consent.

Conflict: prefer the more specific project signal (e.g. file under a Vue plugin vs an Android module).

## Authentication

This MCP uses standard OAuth 2.1 at the transport layer. The MCP client (e.g. Cursor / Claude Code / Codex / OpenCode) must Connect / authorize in its MCP panel. Do not invent device-code or auth_login flows.

## Device automation tools

For live device UI inspection use get_page_summary / find_nodes / screenshots as needed. Prefer slim summaries over full trees.

Local mode keeps connections per phone and can hold several phones at once. Call list_devices to see paired devices; pass \`device\` (ADB serial or 12-char device ID prefix from list_devices / pairing output) to any device tool to target one phone. Omit \`device\` to use the default device (ASSISTS_MCP_DEVICE_ID or the last paired/selected one). Cloud mode has a single active device and ignores per-call selection.

When the accessibility tree has no stable viewId/text (or you need visual text), use ocr_screen_texts / find_text_position instead: they capture the screen and run on-device ML Kit Chinese OCR. Requires Android 11+/API 30 and screen capture capability. Prefer find_nodes / findById / findByTags first (cheaper, more stable); use OCR as fallback. Recognition auto-hides overlays and is slower — budget the timeoutMs (default 60s). Use returned centerX/centerY with a gesture-click to tap.

## execute_js return values (do not misread)

Three layers of "ok":

1. MCP/transport error → tool \`isError\` (relay/device offline).
2. Runner envelope \`ok\` → script finished without throw/timeout (not business success).
3. \`result\` → AssistsX / AssistsXAsync business value after SDK unwrap.

Examples: \`{ ok: true, result: false }\` = click/gesture failed; \`{ ok: true, result: [] }\` = find miss; \`{ ok: true, result: null }\` = script had no return. Always check \`result\` length/boolean/nodeId. Prefer \`return { found, nodeId, clicked, pkg }\`. SDK \`timeout\` is seconds; \`execute_js.timeoutMs\` is milliseconds.

## execute_js gesture signature (avoid these pitfalls)

\`AssistsXAsync.performLinearGesture(startPoint, endPoint, { duration?, timeout? })\` takes TWO point objects plus an options object — NOT an array of points plus a duration. Wrong form \`performLinearGesture([p1, p2], 300)\` makes native arg parsing throw before the gesture is dispatched; the Runner then returns an empty string \`""\` as \`result\` (which looks like success but did nothing). \`Step.performLinearGesture\`, \`AssistsX.performLinearGesture\`, and \`AssistsXAsync.performLinearGesture\` all share the same signature. \`clickByGesture(x, y, duration?)\` is fine as-is.

## execute_js history (get_mcp_js_run_logs)

When diagnosing why a past execute_js call behaved unexpectedly (e.g. found no nodes, returned null, or failed silently), use get_mcp_js_run_logs to read the device-side execution records. Filter by date (yyyy-MM-dd) or a from/to timestamp range; pass includeCode=true to see the exact code that ran (receivedCode + trimmed executedCode). The device keeps only the newest 100 records.
`.trim()
