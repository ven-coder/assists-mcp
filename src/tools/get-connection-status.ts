/**
 * get_connection_status — 当前 MCP ↔ 手机连接状态
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { connectionManager } from '../connection/connection-manager.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerGetConnectionStatus(server: McpServer): void {
  server.registerTool(
    'get_connection_status',
    {
      title: 'Get AssistsX connection status',
      description:
        'Return the current connection state between assists-mcp and the phone companion ' +
        '(disconnected / scanning / discovered / connecting / connected / reconnecting / failed).',
      inputSchema: {},
    },
    async () => {
      try {
        return okResult(await connectionManager.refreshStatus())
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
