/**
 * MCP tool: auth_status — 当前 OAuth Bearer 与订阅状态
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getAssistsServerUrl, getMcpResourceUrl, getOAuthIssuerUrl } from '../config.js'
import { getAuthStore } from '../auth/auth-context.js'
import { fetchAuthStatus } from '../auth/ensure-auth.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerAuthStatus(server: McpServer): void {
  server.registerTool(
    'auth_status',
    {
      title: 'Assists auth status',
      description:
        'Return assists-server sign-in and subscription status for the current MCP OAuth Bearer. ' +
        'If authenticated=false, complete OAuth in your MCP client (e.g. Cursor / Claude Code / Codex / OpenCode). ' +
        'Do not use device-code login tools.',
      inputSchema: {},
    },
    async () => {
      try {
        const creds = await getAuthStore().load()
        const status = await fetchAuthStatus()
        return okResult({
          mode: 'oauth',
          serverUrl: getAssistsServerUrl(),
          resource: getMcpResourceUrl(),
          authorizationServer: getOAuthIssuerUrl(),
          hasStoredCredentials: Boolean(creds?.accessToken),
          ...status,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
