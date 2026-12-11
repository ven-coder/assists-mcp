/**
 * MCP tool: find_text_position — 截屏识别指定词组在屏幕上的位置（基于设备端 ML Kit 中文 OCR）
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { executeJs, resolveBaseUrl } from '../client/node-service.js'
import { baseUrlSchema, deviceSchema, errResult, okResult } from '../utils/mcp-response.js'
import { z } from 'zod'

const regionSchema = z
  .object({
    left: z.number().int().describe('Region left (px).'),
    top: z.number().int().describe('Region top (px).'),
    right: z.number().int().describe('Region right (px).'),
    bottom: z.number().int().describe('Region bottom (px).'),
  })
  .optional()
  .describe(
    'Optional screen region to limit recognition (left/top/right/bottom in px). ' +
      'Omitting searches the full screen.',
  )

const inputSchema = {
  targetText: z
    .string()
    .min(1)
    .describe('The phrase to locate on the screen (Chinese or latin). Required.'),
  region: regionSchema,
  rotationDegrees: z
    .number()
    .int()
    .min(0)
    .max(360)
    .optional()
    .describe('Image rotation degrees. Default: 0.'),
  timeoutMs: z
    .number()
    .int()
    .min(1000)
    .max(120000)
    .optional()
    .describe('Execution timeout in milliseconds. Default: 60000.'),
  baseUrl: baseUrlSchema,
  device: deviceSchema,
}

export type FindTextPositionArgs = {
  targetText: string
  region?: { left: number; top: number; right: number; bottom: number }
  rotationDegrees?: number
  timeoutMs?: number
  baseUrl?: string
  device?: string
}

type OcrPayload = {
  supported?: boolean
  reason?: string
  error?: string
  found?: boolean
  fullText?: string
  positions?: unknown[]
  processingTimeMillis?: number
}

function buildFindJs(args: FindTextPositionArgs): string {
  const rotationDegrees = args.rotationDegrees ?? 0
  const timeoutSec = Math.max(10, Math.round((args.timeoutMs ?? 60000) / 1000))
  const targetText = JSON.stringify(args.targetText.trim())
  const regionParams = args.region
    ? `left:${args.region.left},top:${args.region.top},right:${args.region.right},bottom:${args.region.bottom},`
    : ''
  return `const mlk = (typeof AssistsXJS !== 'undefined' && AssistsXJS.mlkit) || null;
if (!mlk) {
  return { supported: false, reason: 'mlkit module not available in MCP Runner' };
}
try {
  const res = await mlk.findPhrasePositions(${targetText}, { ${regionParams}rotationDegrees: ${rotationDegrees}, timeout: ${timeoutSec} });
  if (!res || !Array.isArray(res.positions)) {
    return { supported: true, found: false, fullText: (res && res.fullText) || '', positions: [] };
  }
  const found = res.positions.length > 0;
  const positions = res.positions.map(function (p) {
    return {
      text: p.text,
      left: p.left, top: p.top, right: p.right, bottom: p.bottom,
      centerX: Math.round((p.left + p.right) / 2),
      centerY: Math.round((p.top + p.bottom) / 2),
    };
  });
  return { supported: true, found: found, fullText: res.fullText, positions: positions, processingTimeMillis: res.processingTimeMillis };
} catch (e) {
  return { supported: true, error: String((e && e.message) || e) };
}`
}

export function registerFindTextPosition(server: McpServer): void {
  server.registerTool(
    'find_text_position',
    {
      title: 'Find Text Position on Screen (OCR)',
      description:
        'Capture the current screen and use on-device ML Kit Chinese OCR to locate the given ' +
        'phrase, returning its bounding boxes and center coordinates for tapping. ' +
        'Requires Android 11 (API 30+), screen capture capability, and MCP remote JS enabled. ' +
        'The recognition auto-hides and restores overlays. ' +
        'Use as an OCR fallback when the accessibility tree has no stable viewId/text.',
      inputSchema,
    },
    async (args: FindTextPositionArgs) => {
      try {
        const baseUrl = resolveBaseUrl(args.baseUrl)
        const result = await executeJs(baseUrl, {
          code: buildFindJs(args),
          timeoutMs: args.timeoutMs,
        }, args.device)
        if (result && typeof result === 'object' && result.ok === false) {
          const detail = [result.error, result.code].filter(Boolean).join(' | ')
          return errResult(new Error(detail || 'OCR execution failed'))
        }
        const payload = result?.result as OcrPayload | null | undefined
        if (payload == null) {
          return errResult(new Error('OCR returned no data'))
        }
        if (payload.supported === false) {
          return errResult(new Error(payload.reason || 'OCR not supported on device'))
        }
        if (payload.error) {
          return errResult(new Error(String(payload.error)))
        }
        return okResult(payload)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}