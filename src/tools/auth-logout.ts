/**
 * MCP tool: auth_logout — 清除本 session 缓存的 Bearer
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
        'Clear the Bearer token cached for this MCP session. ' +
        'To fully revoke access, disconnect / clear OAuth for this MCP server in the client (e.g. Cursor / Claude Code / Codex / OpenCode).',
      inputSchema: {},
    },
    async () => {
      try {
        await getAuthStore().clear()
        return okResult({
          ok: true,
          mode: 'oauth',
          cleared: true,
          message:
            'Session credentials cleared. Re-authorize via your MCP client (e.g. Cursor Connect / claude mcp auth / codex mcp login / opencode mcp auth) if needed.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
