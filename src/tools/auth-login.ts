/**
 * MCP tool: auth_login — 设备码登录 assists-server
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { getAssistsServerUrl, isHttpTransport } from '../config.js'
import { runDeviceLogin } from '../auth/device-login.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerAuthLogin(server: McpServer): void {
  server.registerTool(
    'auth_login',
    {
      title: 'Assists cloud login',
      description:
        'Sign in to assists-server for MCP cloud relay using the device authorization flow. ' +
        'Returns verificationUri — open it in a browser and approve the user code. ' +
        'stdio: tokens persist in ~/.assists-mcp/credentials.json. ' +
        'HTTP: tokens are kept in this MCP session memory only (isolated per client).',
      inputSchema: {
        openBrowser: z
          .boolean()
          .optional()
          .describe(
            'Open verification URL in the default browser. ' +
              'Default: true for stdio, false for HTTP (remote host has no user browser).',
          ),
        client: z
          .enum(['cursor', 'opencode', 'claude', 'claude-desktop', 'claude-cli'])
          .optional()
          .describe(
            'Host app to return to after approval (appends ?client= on the authorize URL). ' +
              'claude / claude-cli → Claude Code CLI; claude-desktop → Claude Desktop. ' +
              'Defaults to ASSISTS_MCP_CLIENT or auto-detect.',
          ),
      },
    },
    async (args, extra) => {
      try {
        const defaultOpenBrowser = !isHttpTransport()
        const openBrowser =
          args.openBrowser !== undefined
            ? args.openBrowser
            : defaultOpenBrowser

        const result = await runDeviceLogin({
          openBrowser,
          client: args.client,
          onVerificationReady: async ({ userCode, verificationUri }) => {
            const message =
              `Open this URL to approve MCP login (code ${userCode}): ${verificationUri}`
            const progressToken = extra._meta?.progressToken
            if (progressToken !== undefined) {
              await extra.sendNotification({
                method: 'notifications/progress',
                params: {
                  progressToken,
                  progress: 0,
                  total: 1,
                  message,
                },
              })
            }
          },
        })

        return okResult({
          ok: true,
          mode: 'cloud',
          serverUrl: getAssistsServerUrl(),
          userCode: result.userCode,
          verificationUri: result.verificationUri,
          openBrowser,
          message:
            'Signed in successfully. Use scan_devices / connect_device to pick an online cloud device.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
