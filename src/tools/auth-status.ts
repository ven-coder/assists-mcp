/**
 * MCP tool: auth_status — 云端登录与订阅状态
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getAssistsServerUrl } from '../config.js'
import { getAuthStore } from '../auth/auth-context.js'
import { fetchAuthStatus } from '../auth/ensure-auth.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerAuthStatus(server: McpServer): void {
  server.registerTool(
    'auth_status',
    {
      title: 'Assists auth status',
      description:
        'Return assists-server sign-in and subscription status for MCP cloud relay ' +
        '(credentials are scoped to this MCP session). ' +
        'After auth_login, poll this until authenticated=true. ' +
        'The user approves in the browser that the Agent opened on the USER computer ' +
        '(not on the remote MCP server).',
      inputSchema: {},
    },
    async () => {
      try {
        const creds = await getAuthStore().load()
        const status = await fetchAuthStatus()
        return okResult({
          mode: 'cloud',
          serverUrl: getAssistsServerUrl(),
          hasStoredCredentials: Boolean(creds?.accessToken),
          ...status,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
