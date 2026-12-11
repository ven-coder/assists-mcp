/** MCP tool: get_running_plugin — 查询手机当前运行的插件 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getRunningPlugin } from '../client/node-service.js'
import { deviceSchema, errResult, okResult } from '../utils/mcp-response.js'

export function registerGetRunningPlugin(server: McpServer): void {
  server.registerTool(
    'get_running_plugin',
    {
      title: 'Get Running Plugin',
      description: 'Return the plugin currently running on the connected phone, including its packageName and starting/running status. Requires OAuth Connect.',
      inputSchema: { device: deviceSchema },
    },
    async ({ device }: { device?: string }) => {
      try {
        return okResult(await getRunningPlugin(device))
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
