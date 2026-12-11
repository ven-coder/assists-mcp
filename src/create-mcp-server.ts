/**
 * 创建并注册全部工具的 McpServer（每个 Streamable HTTP session 一份）
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { PACKAGE_VERSION, isLocalMode } from './config.js'
import { runWithAuthStore } from './auth/auth-context.js'
import type { AuthStore } from './auth/auth-store.js'
import { registerGetCurrentPageNodes } from './tools/get-current-page-nodes.js'
import { registerFindNodes } from './tools/find-nodes.js'
import { registerGetPageSummary } from './tools/get-page-summary.js'
import { registerGetSubtree } from './tools/get-subtree.js'
import { registerSavePageNodes } from './tools/save-page-nodes.js'
import { registerGetScreenScreenshot } from './tools/get-screen-screenshot.js'
import { registerGetNodeScreenshot } from './tools/get-node-screenshot.js'
import { registerCreateAssistsxVue } from './tools/create-assistsx-vue.js'
import { registerGetConnectionStatus } from './tools/get-connection-status.js'
import { registerExecuteJs } from './tools/execute-js.js'
import { registerOcrScreenTexts } from './tools/ocr-screen.js'
import { registerFindTextPosition } from './tools/find-text-position.js'
import { registerGetPluginLogs } from './tools/get-plugin-logs.js'
import { registerGetJsRunLogs } from './tools/get-mcp-js-run-logs.js'
import { registerInstallLanPlugin } from './tools/install-lan-plugin.js'
import { registerListPlugins } from './tools/list-plugins.js'
import { registerRunPlugin } from './tools/run-plugin.js'
import { registerGetRunningPlugin } from './tools/get-running-plugin.js'
import { registerStopPlugin } from './tools/stop-plugin.js'
import { registerAuthStatus } from './tools/auth-status.js'
import { registerSearchAssistsxJsDocs } from './tools/search-assistsx-js-docs.js'
import { registerSearchAssistsDocs } from './tools/search-assists-docs.js'
import { registerSearchAssistsxPracticesDocs } from './tools/search-assistsx-practices-docs.js'
import { registerDocsResources } from './docs/register-docs-resources.js'
import { registerAssistsDocsResources } from './docs/register-assists-docs-resources.js'
import { registerAssistsxPracticesDocsResources } from './docs/register-assistsx-practices-docs-resources.js'
import { registerSkillsResources } from './skills/register-skills-resources.js'
import { ASSISTS_MCP_INSTRUCTIONS } from './docs/server-instructions.js'
import { instrumentToolCallLogging } from './utils/tool-call-logger.js'
import { registerPairDevice } from './tools/pair-device.js'
import { registerListDevices } from './tools/list-devices.js'
import { registerDiscoverDevices } from './tools/discover-devices.js'
import { registerForgetDevice } from './tools/forget-device.js'

type RegisterTool = McpServer['registerTool']

/** 每个工具 handler 在本 session 的 AuthStore 上下文中执行 */
function bindAuthStoreToToolHandlers(
  server: McpServer,
  store: AuthStore,
): void {
  const original = server.registerTool.bind(server) as RegisterTool

  server.registerTool = ((name, config, cb) => {
    const wrapped = ((...args: unknown[]) =>
      runWithAuthStore(store, async () =>
        (cb as (...a: unknown[]) => unknown)(...args),
      )) as typeof cb

    if (isLocalMode() && config.description) {
      config = { ...config, description: config.description
        .replaceAll('Requires OAuth Connect.', 'Requires a paired device.')
        .replaceAll('OAuth Connect;', 'a paired device;')
        .replaceAll('cloud MCP relay enabled', 'local MCP enabled') }
    }
    return original(name, config, wrapped)
  }) as RegisterTool
}

function createAssistsMcpServer(store: AuthStore): McpServer {
  const server = new McpServer(
    {
      name: 'assists-mcp',
      version: PACKAGE_VERSION,
    },
    {
      instructions: isLocalMode()
        ? ASSISTS_MCP_INSTRUCTIONS.replace(
            'This MCP uses standard OAuth 2.1 at the transport layer. The MCP client (e.g. Cursor / Claude Code / Codex / OpenCode) must Connect / authorize in its MCP panel. Do not invent device-code or auth_login flows.',
            'Local stdio mode does not require OAuth. Pair the device before using device tools.',
          )
        : ASSISTS_MCP_INSTRUCTIONS,
    },
  )

  // 先绑定 AuthStore，再包装上报（上报用闭包 store，不依赖 ALS）
  bindAuthStoreToToolHandlers(server, store)
  instrumentToolCallLogging(server, store)

  registerAuthStatus(server)
  if (isLocalMode()) {
    registerPairDevice(server)
    registerListDevices(server)
    registerDiscoverDevices(server)
    registerForgetDevice(server)
  }

  registerGetConnectionStatus(server)

  registerGetPageSummary(server)
  registerFindNodes(server)
  registerGetSubtree(server)
  registerGetCurrentPageNodes(server)
  registerSavePageNodes(server)
  registerGetScreenScreenshot(server)
  registerGetNodeScreenshot(server)
  registerExecuteJs(server)
  registerOcrScreenTexts(server)
  registerFindTextPosition(server)
  registerGetPluginLogs(server)
  registerGetJsRunLogs(server)
  registerInstallLanPlugin(server)
  registerListPlugins(server)
  registerRunPlugin(server)
  registerGetRunningPlugin(server)
  registerStopPlugin(server)
  registerCreateAssistsxVue(server)

  // 嵌入文档语料（目录缺失时跳过；访问需登录+订阅）
  registerDocsResources(server, store)
  registerSearchAssistsxJsDocs(server)
  registerAssistsDocsResources(server, store)
  registerSearchAssistsDocs(server)
  registerAssistsxPracticesDocsResources(server, store)
  registerSearchAssistsxPracticesDocs(server)

  // Agent Skills（skill://；目录缺失时跳过）
  registerSkillsResources(server, store)

  return server
}

export { createAssistsMcpServer }
