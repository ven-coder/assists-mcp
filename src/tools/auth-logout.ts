/**
 * MCP tool: auth_logout — 清除云端凭证
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getAssistsMcpMode } from '../config.js'
import { clearCredentials } from '../auth/auth-store.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerAuthLogout(server: McpServer): void {
  server.registerTool(
    'auth_logout',
    {
      title: 'Assists cloud logout',
      description:
        'Clear stored assists-server credentials (~/.assists-mcp/credentials.json). ' +
        'Cloud relay tools will require auth_login again.',
      inputSchema: {},
    },
    async () => {
      try {
        const mode = getAssistsMcpMode()
        await clearCredentials()
        return okResult({
          ok: true,
          mode,
          cleared: true,
          message:
            mode === 'cloud'
              ? 'Signed out. Run auth_login before using cloud relay tools.'
              : 'Stored cloud credentials cleared (local mode unaffected).',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
