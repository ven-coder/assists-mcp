#!/usr/bin/env node
/**
 * assists-mcp — AssistsX 节点分析服务 MCP Server（stdio）
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { connectionManager } from './connection/connection-manager.js'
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

const PACKAGE_VERSION = '0.6.0'

async function main(): Promise<void> {
  const server = new McpServer({
    name: 'assists-mcp',
    version: PACKAGE_VERSION,
  })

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
  registerCreateAssistsxVue(server)

  // 启动时尝试自动连接上次设备（失败则保持 disconnected，等 Agent 触发扫描）
  void connectionManager.start()

  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error('assists-mcp failed to start:', err)
  process.exit(1)
})
