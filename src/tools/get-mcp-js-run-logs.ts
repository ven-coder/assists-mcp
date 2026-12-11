/**
 * MCP tool: get_mcp_js_run_logs — 读取设备上 MCP 远程 JS 执行日志
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { fetchJsRunLogs, resolveBaseUrl } from '../client/node-service.js'
import { baseUrlSchema, deviceSchema, errResult, okResult } from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  date: z
    .string()
    .optional()
    .describe('Filter by day, format yyyy-MM-dd (device local time). Omit for any date.'),
  fromTime: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Include records at/after this timestamp (epoch milliseconds). ' +
        'Combine with toTime to narrow a time range.',
    ),
  toTime: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Include records at/before this timestamp (epoch milliseconds). ' +
        'Combine with fromTime to narrow a time range.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Max records to return (newest first). Default: 20.'),
  includeCode: z
    .boolean()
    .optional()
    .describe(
      'Whether to include the full receivedCode / executedCode in each record. ' +
        'Default: false (only code lengths are returned to keep the response small).',
    ),
  baseUrl: baseUrlSchema,
  device: deviceSchema,
}

export type GetJsRunLogsArgs = {
  date?: string
  fromTime?: number
  toTime?: number
  limit?: number
  includeCode?: boolean
  baseUrl?: string
  device?: string
}

export function registerGetJsRunLogs(server: McpServer): void {
  server.registerTool(
    'get_mcp_js_run_logs',
    {
      title: 'Get MCP JS Run Logs',
      description:
        'Read the most recent MCP remote JS execution records on the connected device. ' +
        'Each record captures the code received from assists-mcp (receivedCode), the trimmed ' +
        'code that actually ran in the Runner (executedCode), and the execution result ' +
        '(ok / result / error / code). Records are kept on the device (newest 100) and can be ' +
        'filtered by date (yyyy-MM-dd) or a from/to timestamp range to avoid pulling everything. ' +
        'Set includeCode=true to fetch the full code text. ' +
        'Requires AssistsX cloud MCP relay enabled on the phone.',
      inputSchema,
    },
    async (args: GetJsRunLogsArgs) => {
      try {
        const baseUrl = resolveBaseUrl(args.baseUrl)
        const result = await fetchJsRunLogs(baseUrl, {
          date: args.date,
          fromTime: args.fromTime,
          toTime: args.toTime,
          limit: args.limit,
          includeCode: args.includeCode,
        }, args.device)
        return okResult(result)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
