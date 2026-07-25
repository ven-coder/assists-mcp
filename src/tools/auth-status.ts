/**
 * MCP tool: auth_status — 云端登录与订阅状态
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getAssistsMcpMode, getAssistsServerUrl } from '../config.js'
import { fetchAuthStatus } from '../auth/ensure-auth.js'
import { loadCredentials } from '../auth/auth-store.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerAuthStatus(server: McpServer): void {
  server.registerTool(
    'auth_status',
    {
      title: 'Assists auth status',
      description:
        'Return assists-server sign-in and subscription status for cloud MCP mode. ' +
        'In local mode, reports mode=local without server credentials.',
      inputSchema: {},
    },
    async () => {
      try {
        const mode = getAssistsMcpMode()
        if (mode === 'local') {
          return okResult({
            mode,
            serverUrl: getAssistsServerUrl(),
            authenticated: false,
            subscriptionActive: false,
            message: 'Local mode — LAN discovery is used; cloud auth is not required.',
          })
        }

        const creds = await loadCredentials()
        const status = await fetchAuthStatus()
        return okResult({
          mode,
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
