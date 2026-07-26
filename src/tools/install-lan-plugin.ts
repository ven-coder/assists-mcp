/**
 * MCP tool: install_lan_plugin — 将局域网插件配置保存到手机
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { installLanPlugin } from '../client/node-service.js'
import { errResult, okResult } from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  url: z
    .string()
    .min(1)
    .describe(
      'LAN base URL that is ALREADY being served (e.g. http://192.168.1.10:5173). ' +
        'Must be reachable from the phone. Not a local filesystem path. ' +
        'Start the plugin with npm run dev (or equivalent) before calling this tool.',
    ),
}

export type InstallLanPluginArgs = {
  url: string
}

export function registerInstallLanPlugin(server: McpServer): void {
  server.registerTool(
    'install_lan_plugin',
    {
      title: 'Install LAN Plugin Config',
      description:
        'Install a LAN/remote AssistsX plugin on the connected phone by fetching ' +
        'assistsx_plugin_config.json (or plugin.json / config.json) from the given URL ' +
        'and saving metadata locally (same as UI “scan LAN / add online plugin”). ' +
        'Does not download a ZIP. Upserts by packageName. ' +
        'Prerequisites: auth_login → connect_device; phone and plugin host on the same LAN; ' +
        'MUST start the plugin first with npm run dev (or project start/dev) so the URL is ' +
        'reachable and the config file can be fetched. ' +
        'After install, use run_plugin (keep npm run dev running).',
      inputSchema,
    },
    async (args: InstallLanPluginArgs) => {
      try {
        const result = await installLanPlugin({ url: args.url.trim() })
        return okResult(result)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
