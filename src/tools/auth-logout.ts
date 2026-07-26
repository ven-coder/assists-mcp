/**
 * MCP tool: auth_logout — 清除云端凭证
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getAuthStore } from '../auth/auth-context.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerAuthLogout(server: McpServer): void {
  server.registerTool(
    'auth_logout',
    {
      title: 'Assists cloud logout',
      description:
        'Clear stored assists-server credentials for this MCP session ' +
        '(stdio: ~/.assists-mcp/credentials.json; HTTP: in-memory session only). ' +
        'Cloud relay tools will require auth_login again.',
      inputSchema: {},
    },
    async () => {
      try {
        await getAuthStore().clear()
        return okResult({
          ok: true,
          mode: 'cloud',
          cleared: true,
          message: 'Signed out. Run auth_login before using cloud relay tools.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
