/**
 * MCP tool: list_plugins — 列出手机上已安装的插件
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { listPlugins } from '../client/node-service.js'
import { deviceSchema, errResult, okResult } from '../utils/mcp-response.js'

export function registerListPlugins(server: McpServer): void {
  server.registerTool(
    'list_plugins',
    {
      title: 'List Installed Plugins',
      description:
        'List AssistsX plugins installed on the connected phone (name, packageName, path/URL, ' +
        'version, overlay flag). Use before run_plugin to pick packageName, or after ' +
        'install_lan_plugin to verify. Requires OAuth Connect.',
      inputSchema: { device: deviceSchema },
    },
    async ({ device }: { device?: string }) => {
      try {
        const result = await listPlugins(device)
        return okResult(result)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
