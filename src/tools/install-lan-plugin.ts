/**
 * MCP tool: install_lan_plugin — 将局域网插件配置保存到手机
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { installLanPlugin } from '../client/node-service.js'
import { deviceSchema, errResult, okResult } from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  url: z
    .string()
    .min(1)
    .describe(
      'LAN base URL that is ALREADY being served from the USER computer plugin project ' +
        '(e.g. http://192.168.1.10:5173). Must be reachable from the phone. ' +
        'Not a filesystem path. Start the plugin with npm run dev on the USER computer before calling this tool.',
    ),
  device: deviceSchema,
}

export type InstallLanPluginArgs = {
  url: string
  device?: string
}

export function registerInstallLanPlugin(server: McpServer): void {
  server.registerTool(
    'install_lan_plugin',
    {
      title: 'Install LAN Plugin Config',
      description:
        'Install a LAN AssistsX plugin on the connected phone by fetching ' +
        'assistsx_plugin_config.json (or plugin.json / config.json) from the given URL ' +
        'and saving plugin metadata on the phone (same as UI “scan LAN / add online plugin”). ' +
        'Does not download a ZIP. Upserts by packageName. ' +
        'Prerequisites: OAuth Connect; phone and the USER computer on the same LAN; ' +
        'CRITICAL: start the plugin first with `npm run dev` (or project start/dev) in the plugin project ' +
        'on the USER computer via the Agent local shell — NOT on the remote MCP server — so the URL is reachable. ' +
        'After install, use run_plugin (keep npm run dev running on the USER computer).',
      inputSchema,
    },
    async (args: InstallLanPluginArgs) => {
      try {
        const result = await installLanPlugin({ url: args.url.trim() }, args.device)
        return okResult(result)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
