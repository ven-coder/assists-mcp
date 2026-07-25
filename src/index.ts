#!/usr/bin/env node
/**
 * assists-mcp — AssistsX 云端中继 MCP Server（stdio / HTTP）
 */

import './load-env.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { getAssistsServerUrl, isHttpTransport } from './config.js'
import { createAssistsMcpServer } from './create-mcp-server.js'
import { startHttpTransport } from './transport/http-transport.js'

async function main(): Promise<void> {
  console.error(
    `assists-mcp — cloud relay via ${getAssistsServerUrl()}`,
  )

  if (isHttpTransport()) {
    // HTTP：每会话独立 McpServer + StreamableHTTP session
    await startHttpTransport()
    return
  }

  const server = createAssistsMcpServer()
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error('assists-mcp failed to start:', err)
  process.exit(1)
})
