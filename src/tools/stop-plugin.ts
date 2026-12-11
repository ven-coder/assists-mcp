/** MCP tool: stop_plugin — 退出手机当前运行的指定插件 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { stopPlugin } from '../client/node-service.js'
import { deviceSchema, errResult, okResult } from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  packageName: z
    .string()
    .trim()
    .min(1)
    .describe('packageName of the currently running plugin, from get_running_plugin or run_plugin.'),
  device: deviceSchema,
}

export function registerStopPlugin(server: McpServer): void {
  server.registerTool(
    'stop_plugin',
    {
      title: 'Stop Running Plugin',
      description: 'Exit the currently running AssistsX plugin if packageName matches. The response includes the current plugin when the name does not match. Use before run_plugin when switching plugins.',
      inputSchema,
    },
    async ({ packageName, device }: { packageName: string; device?: string }) => {
      try {
        return okResult(await stopPlugin({ packageName }, device))
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
