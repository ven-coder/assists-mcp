/**
 * MCP initialize instructions：软引导 Agent 按所用库选择语料 / 工具
 */

export const ASSISTS_MCP_INSTRUCTIONS = `
AssistsX MCP helps automate Android accessibility workflows, author assistsx-js plugins, and consult Assists Android (Kotlin) docs.

## Soft trigger keywords (prefer calling tools)

If the user message or task mentions any of these (Chinese or English), prefer using this MCP before answering from memory:

- Product / brand: AIS, Assists, AssistsX, assistsx-js, assists-mcp, assists-base
- Device / UI: 设备, device, 手机, companion, 连接设备, connect_device
- Nodes / page: 节点, node, 控件, viewId, 选择器, selector, 页面结构, accessibility
- JS plugin APIs: AssistsX, AssistsXAsync, Step (JS), findById, findByTags, gesture, 手势, 插件, create-assistsx-vue
- Native APIs: AssistsCore, AssistsService, AssistsWindowManager, AccessibilityService, 原生步骤器

These are soft preferences, not hard rules. Skip when the conversation is clearly unrelated.

## Documentation corpora (pick one)

This server embeds TWO separate doc corpora. Do NOT mix them as the primary source.

| Corpus | Search tool | Resource scheme | When to use |
|--------|-------------|-----------------|-------------|
| assistsx-js-docs | search_assistsx_js_docs | assistsx-js-docs:// | package.json / imports of "assistsx-js"; create-assistsx-vue; assistsx_plugin_config.json; Vue/Vite AssistsX plugins; JS AssistsX / Step APIs |
| assists-docs | search_assists_docs | assists-docs:// | Gradle assists-base / assists-web / …; Kotlin AssistsCore / AssistsService / AssistsWindowManager; com.ven.assists; native automation |

Routing:
1. Detect library from workspace signals (open files, package.json, build.gradle) or explicit user wording.
2. Call ONLY the matching search_*_docs tool.
3. resources/read only 1–3 returned uris from that scheme. Do NOT list/read the entire corpus.
4. Writing a JS plugin but needing Bridge injection/permission semantics: primary = search_assistsx_js_docs; optionally also search_assists_docs for web.* and read at most one extra Native doc.
5. Never answer AssistsCore Kotlin questions from assistsx-js-docs:// bodies. Never treat assists-docs as the primary API guide for assistsx-js script APIs.
6. Live screen / current UI only (no library coding) → connect_device / get_page_summary / find_nodes / screenshots; skip docs corpora unless coding next.

Conflict: prefer the more specific project signal (e.g. file under a Vue plugin vs an Android module).

## Authentication

This MCP uses standard OAuth 2.1 at the transport layer. The client (e.g. Cursor) must Connect / authorize in the MCP panel. Do not invent device-code or auth_login flows.

## Device automation tools

For live device UI inspection use connect_device / get_page_summary / find_nodes / screenshots as needed. Prefer slim summaries over full trees.
`.trim()
