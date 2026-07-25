#!/usr/bin/env node
/**
 * assists-mcp — AssistsX 节点分析服务 MCP Server（stdio / HTTP）
 */

import './load-env.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  getAssistsMcpMode,
  isHttpTransport,
  isLocalMode,
} from './config.js'
import { connectionManager } from './connection/connection-manager.js'
import { createAssistsMcpServer } from './create-mcp-server.js'
import { startHttpTransport } from './transport/http-transport.js'

async function main(): Promise<void> {
  // local 模式：进程级启动一次自动连接上次 LAN 设备
  if (isLocalMode()) {
    void connectionManager.start()
  } else {
    console.error(
      `assists-mcp mode=${getAssistsMcpMode()} — cloud relay via ${process.env.ASSISTS_SERVER_URL ?? 'http://127.0.0.1:3001'}`,
    )
  }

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
