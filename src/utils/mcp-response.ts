/**
 * MCP 工具公共参数与响应辅助
 */

import { z } from 'zod'
import type { NodeLookupScope } from '../client/node-service.js'
import { NODE_FIELD_KEYS, type NodeFieldKey } from './node-fields.js'

export const fieldEnum = z.enum(
  NODE_FIELD_KEYS as unknown as [NodeFieldKey, ...NodeFieldKey[]],
)

export const scopeSchema = z
  .enum(['active_window', 'all_windows'])
  .optional()
  .describe(
    'Node lookup scope. active_window (default) = current window only; all_windows = all windows.',
  )

export const baseUrlSchema = z
  .string()
  .optional()
  .describe(
    'Override node service base URL, e.g. http://192.168.1.10:8888. ' +
      'Defaults to the connected device from connect_device, then ASSISTS_NODE_SERVICE_URL, ' +
      'then http://127.0.0.1:8888 (adb reverse).',
  )

export const modeSchema = z
  .enum(['slim', 'raw'])
  .optional()
  .describe(
    'slim (default): prune empty/invisible nodes and keep automation-useful fields only ' +
      '(text/des/viewId/className/center/clickable/...). ' +
      'raw: full NodeTree fields (large; use sparingly).',
  )

export type ToolMode = 'slim' | 'raw'

export function resolveScope(scope?: NodeLookupScope): NodeLookupScope {
  return scope ?? 'active_window'
}

export function resolveMode(mode?: ToolMode): ToolMode {
  return mode ?? 'slim'
}

/** 紧凑 JSON，减少 MCP 回灌 token */
export function toToolText(data: unknown): string {
  return JSON.stringify(data)
}

export function okResult(data: unknown) {
  const text = toToolText(data)
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent:
      data && typeof data === 'object'
        ? (data as Record<string, unknown>)
        : { result: data },
  }
}

export function errResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err)
  return {
    content: [{ type: 'text' as const, text: `Error: ${message}` }],
    isError: true as const,
  }
}

/**
 * 返回 PNG 图片 + 紧凑 JSON 元数据（供 Cursor 预览图并读结构化信息）
 */
export function okImageResult(
  pngBytes: Uint8Array,
  meta: Record<string, unknown>,
) {
  const base64 = Buffer.from(pngBytes).toString('base64')
  return {
    content: [
      {
        type: 'image' as const,
        data: base64,
        mimeType: 'image/png',
      },
      {
        type: 'text' as const,
        text: toToolText(meta),
      },
    ],
    structuredContent: meta,
  }
}
