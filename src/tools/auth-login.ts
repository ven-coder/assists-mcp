/**
 * MCP tool: auth_login — 设备码登录 assists-server
 *
 * 生产部署为远端 HTTP MCP：授权链接必须由 Agent 在用户电脑上打开，
 * 绝不能让 MCP 服务器/容器开浏览器。
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { getAssistsServerUrl, isHttpTransport } from '../config.js'
import { startDeviceLogin } from '../auth/device-login.js'
import { fetchAuthStatus } from '../auth/ensure-auth.js'
import { errResult, okResult } from '../utils/mcp-response.js'

/** 给 Agent 的强制动作说明：必须在用户电脑开浏览器，不是 MCP 服务器 */
const AGENT_OPEN_BROWSER_ACTION =
  'REQUIRED: On the USER computer (Cursor Agent shell), open verificationUri with the default browser. ' +
  'This MCP server is remote — it cannot open the user desktop browser. ' +
  'macOS: `open "<verificationUri>"`. ' +
  'Windows: `start "" "<verificationUri>"`. ' +
  'Linux: `xdg-open "<verificationUri>"`. ' +
  'Then call auth_status until authenticated=true.'

export function registerAuthLogin(server: McpServer): void {
  server.registerTool(
    'auth_login',
    {
      title: 'Assists cloud login',
      description:
        'Start assists-server device-code login for cloud MCP relay. ' +
        'Returns verificationUri immediately (pending=true); token polling continues in the background. ' +
        'This MCP is typically hosted remotely (HTTP). ' +
        'CRITICAL: After this tool returns, the Agent MUST open verificationUri on the USER computer ' +
        'via the Agent local shell (macOS `open`, Windows `start`, Linux `xdg-open`). ' +
        'Do NOT run open/xdg-open on the MCP server, and do NOT pass openBrowserInMcpProcess=true for remote MCP. ' +
        'After the user approves in that browser, poll auth_status until authenticated=true, ' +
        'then scan_devices / connect_device. Credentials stay in this MCP session memory.',
      inputSchema: {
        openBrowserInMcpProcess: z
          .boolean()
          .optional()
          .describe(
            'IGNORE for remote/hosted MCP (forced false). ' +
              'Never use this to “open the auth page on the server”. ' +
              'Always open verificationUri from the Agent shell on the USER computer instead.',
          ),
        openBrowser: z
          .boolean()
          .optional()
          .describe(
            'Deprecated alias of openBrowserInMcpProcess. Ignore for remote MCP.',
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
        const already = await fetchAuthStatus()
        if (already.authenticated) {
          return okResult({
            ok: true,
            pending: false,
            authenticated: true,
            subscriptionActive: already.subscriptionActive,
            accountExpiresAt: already.accountExpiresAt,
            serverUrl: getAssistsServerUrl(),
            transport: isHttpTransport() ? 'http' : 'stdio',
            message:
              'Already signed in. Use scan_devices / connect_device if needed.',
          })
        }

        const http = isHttpTransport()
        const requestedOpen =
          args.openBrowserInMcpProcess !== undefined
            ? args.openBrowserInMcpProcess
            : args.openBrowser
        // 远端 HTTP 强制 false；仅本机 stdio 子进程才允许 MCP 进程自己开浏览器
        const openBrowserInMcpProcess = http
          ? false
          : requestedOpen !== undefined
            ? requestedOpen
            : true

        const started = await startDeviceLogin({
          openBrowserInMcpProcess,
          client: args.client,
          onVerificationReady: async ({ userCode, verificationUri }) => {
            const message =
              `Agent must open on USER computer (code ${userCode}): ${verificationUri}`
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
          pending: true,
          authenticated: false,
          transport: http ? 'http' : 'stdio',
          serverUrl: getAssistsServerUrl(),
          userCode: started.userCode,
          verificationUri: started.verificationUri,
          expiresIn: started.expiresIn,
          openBrowserInMcpProcess,
          agentAction: AGENT_OPEN_BROWSER_ACTION,
          message:
            'Device code created. Open verificationUri on the USER computer now ' +
            '(Agent shell), then poll auth_status until authenticated=true.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
