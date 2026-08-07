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
- Plugin engineering: 最佳实践, Queue, Controller, step.data, wyyq, 万域, Vue 插件结构
- Native APIs: AssistsCore, AssistsService, AssistsWindowManager, AccessibilityService, 原生步骤器
- Build automation plugin: 自动化插件, 发朋友圈, 实现插件, WeChat Moments, probe then build

These are soft preferences, not hard rules. Skip when the conversation is clearly unrelated.

## Agent Skills (read before scaffolding a business plugin)

When the user asks to **implement / build an AssistsX automation plugin** (e.g. 微信发朋友圈, 自动化插件, create a Vue plugin that automates an app):

1. **First** resources/read skill://assistsx-js/probe-then-build-vue-plugin/SKILL.md (or list skill://index.json).
2. Follow that skill: connect device → execute_js launch probe → page nodes / execute_js path probe → write probe-session.md → then create_assistsx_vue → codegen from the record → install_lan_plugin → run_plugin.
3. **Do NOT** scaffold or invent app selectors before probing.
4. Optional follow-ups: skill://assistsx-js/probe-then-build-vue-plugin/references/….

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
7. Live screen / current UI only (no library coding) → connect_device / get_page_summary / find_nodes / screenshots; skip docs corpora unless coding next.
8. Building a business automation plugin from a user goal → read skill:// first (see Agent Skills above), then practices + js-docs as in the skill.

Conflict: prefer the more specific project signal (e.g. file under a Vue plugin vs an Android module).

## Authentication

This MCP uses standard OAuth 2.1 at the transport layer. The client (e.g. Cursor) must Connect / authorize in the MCP panel. Do not invent device-code or auth_login flows.

## Device automation tools

For live device UI inspection use connect_device / get_page_summary / find_nodes / screenshots as needed. Prefer slim summaries over full trees.
`.trim()
