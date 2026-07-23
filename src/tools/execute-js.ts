/**
 * MCP tool: execute_js — 在 assistsx_platform 浮窗 Runner 中执行 JS
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { executeJs, resolveBaseUrl } from '../client/node-service.js'
import { baseUrlSchema, errResult, okResult } from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  code: z
    .string()
    .min(1)
    .describe(
      'JavaScript to run in the AssistsX MCP Runner float window. ' +
        'AssistsX, AssistsXAsync, Step, and Node are injected. Return a JSON-serializable value.',
    ),
  timeoutMs: z
    .number()
    .int()
    .min(1000)
    .max(120000)
    .optional()
    .describe('Execution timeout in milliseconds. Default: 30000. Max: 120000.'),
  autoClose: z
    .boolean()
    .optional()
    .describe(
      'Whether to close the float window after execution finishes (success, failure, or timeout). Default: true.',
    ),
  baseUrl: baseUrlSchema,
}

export type ExecuteJsArgs = {
  code: string
  timeoutMs?: number
  autoClose?: boolean
  baseUrl?: string
}

export function registerExecuteJs(server: McpServer): void {
  server.registerTool(
    'execute_js',
    {
      title: 'Execute JS on Device',
      description:
        'Open an AssistsX floating WebView on the connected device, load the MCP JS Runner page, ' +
        'and execute the given JavaScript with AssistsX / AssistsXAsync / Step / Node available. ' +
        'Requires AssistsX Settings → MCP → 允许远程执行 JS. ' +
        'Set autoClose=false to keep the float window open after execution.',
      inputSchema,
    },
    async (args: ExecuteJsArgs) => {
      try {
        const baseUrl = resolveBaseUrl(args.baseUrl)
        const result = await executeJs(baseUrl, {
          code: args.code,
          timeoutMs: args.timeoutMs,
          autoClose: args.autoClose,
        })
        return okResult(result)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
