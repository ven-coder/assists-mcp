/**
 * MCP initialize instructions：软引导 Agent 在相关意图下主动用工具/文档
 */

export const ASSISTS_MCP_INSTRUCTIONS = `
AssistsX MCP helps automate Android accessibility workflows and author assistsx-js plugins.

## Soft trigger keywords (prefer calling tools)

If the user message or task mentions any of these (Chinese or English), prefer using this MCP before answering from memory:

- Product / brand: AIS, Assists, AssistsX, assistsx-js, assists-mcp
- Device / UI: 设备, device, 手机, companion, 连接设备, connect_device
- Nodes / page: 节点, node, 控件, viewId, 选择器, selector, 页面结构, accessibility
- Automation APIs: Step, AssistsX, AssistsXAsync, Node, screenshot, 截图, findById, findByTags, gesture, 手势
- Plugin: 插件, plugin, create-assistsx-vue, 局域网插件

Routing hint:
- Docs / how-to / API usage → search_assistsx_docs, then resources/read 1–3 uris
- Live screen / current UI → auth_* / connect_device / get_page_summary / find_nodes / screenshots
- Both (write automation against a live app) → inspect device first if needed, then consult docs before coding

These are soft preferences, not hard rules. Skip when the conversation is clearly unrelated.

## assistsx-js documentation

This server embeds assistsx-js developer docs as MCP resources (scheme assistsx-docs://).

When the workspace appears to use assistsx-js, proactively consult docs before writing or changing automation code:
1. Detect signals: package.json "assistsx-js"; imports from "assistsx-js"; create-assistsx-vue plugins; APIs above.
2. Ensure auth_login completed with an active subscription (docs require the same auth as device tools).
3. Call search_assistsx_docs with a short focused query (optional tag/api filters).
4. resources/read only 1–3 returned uris. Do NOT list/read the entire docs corpus.
5. Then implement or fix code using the retrieved docs.

## Device automation tools

For live device UI inspection use auth_* / connect_device / get_page_summary / find_nodes / screenshots as needed. Prefer slim summaries over full trees.
`.trim()
