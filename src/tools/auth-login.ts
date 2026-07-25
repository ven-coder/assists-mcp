/**
 * MCP tool: auth_login — 设备码登录 assists-server
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { getAssistsMcpMode, getAssistsServerUrl } from '../config.js'
import { runDeviceLogin } from '../auth/device-login.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerAuthLogin(server: McpServer): void {
  server.registerTool(
    'auth_login',
    {
      title: 'Assists cloud login',
      description:
        'Sign in to assists-server for cloud MCP mode using the device authorization flow. ' +
        'Opens a browser to approve the user code, then stores tokens in ~/.assists-mcp/credentials.json.',
      inputSchema: {
        openBrowser: z
          .boolean()
          .optional()
          .describe('Open verification URL in the default browser. Default: true.'),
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
    async (args) => {
      try {
        const mode = getAssistsMcpMode()
        if (mode !== 'cloud') {
          throw new Error(
            'auth_login is only available when ASSISTS_MCP_MODE=cloud.',
          )
        }

        const result = await runDeviceLogin({
          openBrowser: args.openBrowser !== false,
          client: args.client,
        })

        return okResult({
          ok: true,
          mode,
          serverUrl: getAssistsServerUrl(),
          userCode: result.userCode,
          verificationUri: result.verificationUri,
          message:
            'Signed in successfully. Use scan_devices / connect_device to pick an online cloud device.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
