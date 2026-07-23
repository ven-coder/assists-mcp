/**
 * MCP tool: get_plugin_logs — 列出或读取手机上的插件运行日志
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { fetchPluginLogs, resolveBaseUrl } from '../client/node-service.js'
import { baseUrlSchema, errResult, okResult } from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  packageName: z
    .string()
    .optional()
    .describe(
      'Plugin packageName whose log to read (e.g. com.assistsx.example). ' +
        'Omit to list available plugin logs and the currently running plugin.',
    ),
  fileName: z
    .string()
    .optional()
    .describe(
      'Log base file name without .txt extension. Default: default (plugin isolated logs).',
    ),
  maxChars: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      'Optional max characters to return when reading. Truncates from the start ' +
        '(newest entries are usually at the head). Omit to return full text.',
    ),
  baseUrl: baseUrlSchema,
}

export type GetPluginLogsArgs = {
  packageName?: string
  fileName?: string
  maxChars?: number
  baseUrl?: string
}

export function registerGetPluginLogs(server: McpServer): void {
  server.registerTool(
    'get_plugin_logs',
    {
      title: 'Get Plugin Logs',
      description:
        'List or read AssistsX plugin runtime logs on the connected device. ' +
        'Without packageName: returns available plugins (from log-* dirs) and runningPackageName. ' +
        'With packageName: returns that plugin log text from ' +
        'files/log-{packageName}/{fileName}.txt. ' +
        'Requires AssistsX Companion (node analysis / MCP discoverable / MCP JS run) running.',
      inputSchema,
    },
    async (args: GetPluginLogsArgs) => {
      try {
        const baseUrl = resolveBaseUrl(args.baseUrl)
        const result = await fetchPluginLogs(baseUrl, {
          packageName: args.packageName,
          fileName: args.fileName,
          maxChars: args.maxChars,
        })
        return okResult(result)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
