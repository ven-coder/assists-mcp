/**
 * MCP tool: run_plugin — 在手机上启动已安装插件（含局域网 URL）
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { runPlugin } from '../client/node-service.js'
import { deviceSchema, errResult, okResult } from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  packageName: z
    .string()
    .optional()
    .describe(
      'Installed plugin packageName (from list_plugins or install_lan_plugin). ' +
        'Provide this or url.',
    ),
  url: z
    .string()
    .optional()
    .describe(
      'LAN base URL of an already-installed remote plugin (e.g. http://192.168.1.10:5173), ' +
        'served from the USER computer. Must match the saved path. Provide this or packageName.',
    ),
  device: deviceSchema,
}

export type RunPluginArgs = {
  packageName?: string
  url?: string
  device?: string
}

export function registerRunPlugin(server: McpServer): void {
  server.registerTool(
    'run_plugin',
    {
      title: 'Run Installed Plugin',
      description:
        'Start an installed AssistsX plugin on the connected phone (same as tapping Run ' +
        'in the plugin list). For LAN plugins the phone WebView loads the saved URL. ' +
        'Only one plugin can run at a time: repeating the current plugin returns its state; ' +
        'a different running plugin blocks this start and is included in the response. ' +
        'Use get_running_plugin to inspect it and stop_plugin with its packageName before switching. ' +
        'For a new plugin start, AssistsX is brought to the foreground and the installed-plugin page is selected first. ' +
        'MUST before calling: (1) In the plugin project directory on the USER computer, ' +
        'run and keep `npm run dev` via the Agent local shell (NOT on the remote MCP server) ' +
        'so the LAN URL is reachable; otherwise the plugin UI will fail to load after start. ' +
        '(2) Plugin must already be installed via install_lan_plugin (or appear in list_plugins). ' +
        '(3) OAuth Connect; Accessibility Service enabled on the phone. ' +
        'Provide packageName or url.',
      inputSchema,
    },
    async (args: RunPluginArgs) => {
      try {
        const packageName = args.packageName?.trim()
        const url = args.url?.trim()
        if (!packageName && !url) {
          return errResult(
            new Error(
              'Provide packageName or url. If needed: on the USER computer start npm run dev, then ' +
                'install_lan_plugin, then run_plugin.',
            ),
          )
        }
        const result = await runPlugin({ packageName, url }, args.device)
        return okResult(result)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
