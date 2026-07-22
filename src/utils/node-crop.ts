/**
 * 节点 bounds → 相对截图裁剪矩形（处理 active_window 根偏移）
 */

import type { NodeLookupScope } from '../client/node-service.js'
import type { NodeTree } from './node-fields.js'
import type { CropRect } from './png-crop.js'

export type NodeBounds = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

function asNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

/**
 * 从节点读取 boundsInScreen
 */
export function readNodeBounds(node: NodeTree): NodeBounds | null {
  const b = node.boundsInScreen
  if (!b || typeof b !== 'object') return null
  const o = b as Record<string, unknown>
  const left = asNum(o.left)
  const top = asNum(o.top)
  const right = asNum(o.right)
  const bottom = asNum(o.bottom)
  let width = asNum(o.width)
  let height = asNum(o.height)

  if (left == null || top == null) return null

  if (width == null && right != null) width = right - left
  if (height == null && bottom != null) height = bottom - top
  if (width == null || height == null) return null
  if (width <= 0 || height <= 0) return null

  return {
    left,
    top,
    right: right ?? left + width,
    bottom: bottom ?? top + height,
    width,
    height,
  }
}

/**
 * 计算节点相对当前 PNG 的裁剪矩形。
 * - all_windows：PNG 为整屏，直接用绝对 bounds
 * - active_window：PNG 已按根窗口裁切，需减去根 left/top
 */
export function computeNodeCropRect(
  root: NodeTree,
  node: NodeTree,
  scope: NodeLookupScope,
  padding = 0,
): { bounds: NodeBounds; crop: CropRect; origin: { x: number; y: number } } {
  const bounds = readNodeBounds(node)
  if (!bounds) {
    throw new Error('Node has no valid boundsInScreen')
  }

  let originX = 0
  let originY = 0

  if (scope === 'active_window') {
    const rootBounds = readNodeBounds(root)
    if (rootBounds) {
      originX = rootBounds.left
      originY = rootBounds.top
    }
  }

  const pad = Math.max(0, Math.floor(padding))
  const crop: CropRect = {
    x: bounds.left - originX - pad,
    y: bounds.top - originY - pad,
    width: bounds.width + pad * 2,
    height: bounds.height + pad * 2,
  }

  return {
    bounds,
    crop,
    origin: { x: originX, y: originY },
  }
}
