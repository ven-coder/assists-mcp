#!/usr/bin/env node
/**
 * assists-mcp — AssistsX 节点分析服务 MCP Server（stdio）
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { registerGetCurrentPageNodes } from './tools/get-current-page-nodes.js'
import { registerFindNodes } from './tools/find-nodes.js'
import { registerGetPageSummary } from './tools/get-page-summary.js'
import { registerGetSubtree } from './tools/get-subtree.js'
import { registerSavePageNodes } from './tools/save-page-nodes.js'
import { registerGetScreenScreenshot } from './tools/get-screen-screenshot.js'
import { registerGetNodeScreenshot } from './tools/get-node-screenshot.js'
import { registerCreateAssistsxVue } from './tools/create-assistsx-vue.js'

const PACKAGE_VERSION = '0.4.0'

async function main(): Promise<void> {
  const server = new McpServer({
    name: 'assists-mcp',
    version: PACKAGE_VERSION,
  })

  registerGetPageSummary(server)
  registerFindNodes(server)
  registerGetSubtree(server)
  registerGetCurrentPageNodes(server)
  registerSavePageNodes(server)
  registerGetScreenScreenshot(server)
  registerGetNodeScreenshot(server)
  registerCreateAssistsxVue(server)

  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error('assists-mcp failed to start:', err)
  process.exit(1)
})
