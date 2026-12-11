/**
 * MCP tool: execute_js — 在 assistsx_platform 浮窗 Runner 中执行 JS
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { executeJs, resolveBaseUrl } from '../client/node-service.js'
import { baseUrlSchema, deviceSchema, errResult, okResult } from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  code: z
    .string()
    .min(1)
    .describe(
      'JavaScript to run in the AssistsX MCP Runner float window. ' +
        'AssistsX, AssistsXAsync, Step, and Node are injected. Return a JSON-serializable value. ' +
        'SDK methods already return business values (boolean / Node[] / string); ' +
        'false or [] means the operation found nothing or failed — not a Runner crash. ' +
        'Prefer returning a structured object, e.g. { found, nodeId, clicked }. ' +
        'NOTE: AssistsXAsync.performLinearGesture takes (startPoint, endPoint, { duration, timeout }) ' +
        '— two point objects, NOT an array+number; a wrong call returns an empty string "" instead of boolean.',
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
  device: deviceSchema,
}

export type ExecuteJsArgs = {
  code: string
  timeoutMs?: number
  autoClose?: boolean
  baseUrl?: string
  device?: string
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
        'Response envelope: { ok, result?, error?, code? }. ' +
        'ok=true only means the script finished without throw/timeout; business success is in result ' +
        '(e.g. result:false for failed click, result:[] for find miss). ' +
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
        }, args.device)
        if (result && typeof result === 'object' && result.ok === false) {
          const detail = [result.error, result.code].filter(Boolean).join(' | ')
          return errResult(new Error(detail || 'JS execution failed'))
        }
        return okResult(result)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
