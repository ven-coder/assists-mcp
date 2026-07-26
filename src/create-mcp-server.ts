/**
 * 创建并注册全部工具的 McpServer（stdio 单例 / HTTP 每会话一份）
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { PACKAGE_VERSION } from './config.js'
import { registerGetCurrentPageNodes } from './tools/get-current-page-nodes.js'
import { registerFindNodes } from './tools/find-nodes.js'
import { registerGetPageSummary } from './tools/get-page-summary.js'
import { registerGetSubtree } from './tools/get-subtree.js'
import { registerSavePageNodes } from './tools/save-page-nodes.js'
import { registerGetScreenScreenshot } from './tools/get-screen-screenshot.js'
import { registerGetNodeScreenshot } from './tools/get-node-screenshot.js'
import { registerCreateAssistsxVue } from './tools/create-assistsx-vue.js'
import { registerScanDevices } from './tools/scan-devices.js'
import { registerConnectDevice } from './tools/connect-device.js'
import { registerGetConnectionStatus } from './tools/get-connection-status.js'
import { registerDisconnectDevice } from './tools/disconnect-device.js'
import { registerExecuteJs } from './tools/execute-js.js'
import { registerGetPluginLogs } from './tools/get-plugin-logs.js'
import { registerInstallLanPlugin } from './tools/install-lan-plugin.js'
import { registerListPlugins } from './tools/list-plugins.js'
import { registerRunPlugin } from './tools/run-plugin.js'
import { registerAuthStatus } from './tools/auth-status.js'
import { registerAuthLogin } from './tools/auth-login.js'
import { registerAuthLogout } from './tools/auth-logout.js'
import { instrumentToolCallLogging } from './utils/tool-call-logger.js'

function createAssistsMcpServer(): McpServer {
  const server = new McpServer({
    name: 'assists-mcp',
    version: PACKAGE_VERSION,
  })

  // 须在注册工具前拦截，统一上报调用记录
  instrumentToolCallLogging(server)

  registerAuthStatus(server)
  registerAuthLogin(server)
  registerAuthLogout(server)

  registerScanDevices(server)
  registerConnectDevice(server)
  registerGetConnectionStatus(server)
  registerDisconnectDevice(server)

  registerGetPageSummary(server)
  registerFindNodes(server)
  registerGetSubtree(server)
  registerGetCurrentPageNodes(server)
  registerSavePageNodes(server)
  registerGetScreenScreenshot(server)
  registerGetNodeScreenshot(server)
  registerExecuteJs(server)
  registerGetPluginLogs(server)
  registerInstallLanPlugin(server)
  registerListPlugins(server)
  registerRunPlugin(server)
  registerCreateAssistsxVue(server)

  return server
}

export { createAssistsMcpServer }
