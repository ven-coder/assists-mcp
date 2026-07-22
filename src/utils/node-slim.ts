/**
 * 节点瘦身与空节点剪枝（对齐 wyyq NodeFilter，适配 boundsInScreen）
 */

import type { NodeTree } from './node-fields.js'

export type SlimNode = {
  centerX?: number
  centerY?: number
  className?: string
  children?: SlimNode[]
  des?: string
  hintText?: string
  isClickable?: boolean
  isScrollable?: boolean
  isSelected?: boolean
  packageName?: string
  path?: string
  text?: string
  viewId?: string
}

type BoundsLike = {
  width?: number
  height?: number
  centerX?: number
  centerY?: number
}

function asBounds(node: NodeTree): BoundsLike | undefined {
  const b = node.boundsInScreen
  if (b && typeof b === 'object') return b as BoundsLike
  return undefined
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/**
 * 无信息 / 不可见节点应丢弃
 */
export function shouldPruneNode(node: NodeTree): boolean {
  const bounds = asBounds(node)
  if (bounds) {
    if (bounds.width != null && bounds.width <= 0) return true
    if (bounds.height != null && bounds.height <= 0) return true
    if (bounds.centerX != null && bounds.centerX < 0) return true
    if (bounds.centerY != null && bounds.centerY < 0) return true
  }
  return (
    str(node.hintText) === '' && str(node.text) === '' && str(node.des) === ''
  )
}

/**
 * 剪枝：被丢弃节点的子节点上浮到父级
 */
export function pruneEmptyNodes(
  node: NodeTree,
  skipRootCheck = true,
): NodeTree | NodeTree[] | null {
  const kids = Array.isArray(node.children) ? node.children : []
  const newChildren: NodeTree[] = []
  for (const child of kids) {
    const r = pruneEmptyNodes(child, false)
    if (r == null) continue
    if (Array.isArray(r)) newChildren.push(...r)
    else newChildren.push(r)
  }
  const next: NodeTree = { ...node, children: newChildren }

  if (skipRootCheck) return next
  if (shouldPruneNode(next)) {
    return newChildren.length ? newChildren : null
  }
  return next
}

/**
 * 裁剪为 slim 字段；空串省略；des===text 时去掉 des
 */
export function slimNode(node: NodeTree, includePath = false): SlimNode {
  const bounds = asBounds(node)
  const out: SlimNode = {}

  if (bounds?.centerX != null) out.centerX = bounds.centerX
  if (bounds?.centerY != null) out.centerY = bounds.centerY

  const className = str(node.className)
  if (className) out.className = className

  const text = str(node.text)
  if (text) out.text = text

  const des = str(node.des)
  if (des && des !== text) out.des = des

  const hintText = str(node.hintText)
  if (hintText) out.hintText = hintText

  const viewId = str(node.viewId)
  if (viewId) out.viewId = viewId

  const packageName = str(node.packageName)
  if (packageName) out.packageName = packageName

  if (node.isClickable === true) out.isClickable = true
  if (node.isScrollable === true) out.isScrollable = true
  if (node.isSelected === true) out.isSelected = true

  if (includePath && typeof node.path === 'string' && node.path) {
    out.path = node.path
  }

  const kids = Array.isArray(node.children) ? node.children : []
  if (kids.length) {
    out.children = kids.map((c) => slimNode(c, includePath))
  }

  return out
}

/**
 * 剪枝 + slim；根节点默认不因“无文本”被删
 */
export function pruneAndSlimTree(
  root: NodeTree | null | undefined,
  options?: { includePath?: boolean },
): SlimNode | null {
  if (root == null) return null
  const pruned = pruneEmptyNodes(root, true)
  if (pruned == null || Array.isArray(pruned)) return null
  return slimNode(pruned, options?.includePath === true)
}
