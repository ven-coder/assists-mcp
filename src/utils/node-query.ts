/**
 * 节点树标注 path、扁平化、查找、摘要、子树截取
 */

import type { NodeTree } from './node-fields.js'
import { pruneAndSlimTree, slimNode, type SlimNode } from './node-slim.js'

export type AnnotatedNode = NodeTree & {
  path: string
  children?: AnnotatedNode[]
}

export type FlatNode = {
  path: string
  className?: string
  packageName?: string
  viewId?: string
  text?: string
  des?: string
  hintText?: string
  isClickable?: boolean
  isScrollable?: boolean
  centerX?: number
  centerY?: number
  width?: number
  height?: number
}

function asNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/**
 * DFS 标注 path：根为 "0"，子节点为 "0/1/2"
 */
export function annotatePaths(
  root: NodeTree | null | undefined,
): AnnotatedNode | null {
  if (root == null) return null

  const walk = (node: NodeTree, path: string): AnnotatedNode => {
    const kids = Array.isArray(node.children) ? node.children : []
    return {
      ...node,
      path,
      children: kids.map((child, i) => walk(child, `${path}/${i}`)),
    }
  }

  return walk(root, '0')
}

/**
 * 扁平遍历（保留原始字段，便于查找）
 */
export function flattenNodes(root: NodeTree | null | undefined): FlatNode[] {
  const annotated = annotatePaths(root)
  if (!annotated) return []

  const out: FlatNode[] = []
  const walk = (node: AnnotatedNode) => {
    const bounds =
      node.boundsInScreen && typeof node.boundsInScreen === 'object'
        ? (node.boundsInScreen as Record<string, unknown>)
        : undefined

    out.push({
      path: node.path,
      className: str(node.className) || undefined,
      packageName: str(node.packageName) || undefined,
      viewId: str(node.viewId) || undefined,
      text: str(node.text) || undefined,
      des: str(node.des) || undefined,
      hintText: str(node.hintText) || undefined,
      isClickable: node.isClickable === true ? true : undefined,
      isScrollable: node.isScrollable === true ? true : undefined,
      centerX: asNum(bounds?.centerX),
      centerY: asNum(bounds?.centerY),
      width: asNum(bounds?.width),
      height: asNum(bounds?.height),
    })

    for (const child of node.children ?? []) walk(child)
  }

  walk(annotated)
  return out
}

export type FindNodesQuery = {
  viewId?: string
  text?: string
  des?: string
  className?: string
  match?: 'contains' | 'equals'
  clickableOnly?: boolean
  limit?: number
}

function matchValue(
  actual: string | undefined,
  expected: string,
  mode: 'contains' | 'equals',
): boolean {
  const a = (actual ?? '').trim()
  const e = expected.trim()
  if (!e) return true
  if (mode === 'equals') return a === e
  return a.toLowerCase().includes(e.toLowerCase())
}

/**
 * 按条件查找节点（默认 contains，大小写不敏感）
 */
export function findNodes(
  root: NodeTree | null | undefined,
  query: FindNodesQuery,
): FlatNode[] {
  const mode = query.match ?? 'contains'
  const limit = query.limit ?? 30
  const viewId = query.viewId?.trim() || undefined
  const text = query.text?.trim() || undefined
  const des = query.des?.trim() || undefined
  const className = query.className?.trim() || undefined

  const hasCriterion =
    viewId != null ||
    text != null ||
    des != null ||
    className != null ||
    query.clickableOnly === true
  if (!hasCriterion) return []

  const list = flattenNodes(root)
  const hits: FlatNode[] = []

  for (const node of list) {
    if (viewId != null && !matchValue(node.viewId, viewId, mode)) continue
    if (text != null && !matchValue(node.text, text, mode)) continue
    if (des != null && !matchValue(node.des, des, mode)) continue
    if (className != null && !matchValue(node.className, className, mode)) {
      continue
    }
    if (query.clickableOnly && node.isClickable !== true) continue

    hits.push(node)
    if (hits.length >= limit) break
  }

  return hits
}

export type PageSummary = {
  packageName: string | null
  screenWidth: number
  screenHeight: number
  totalNodes: number
  nodesWithText: number
  nodesWithViewId: number
  clickableNodes: number
  sampleTexts: string[]
  sampleViewIds: string[]
  sampleClickable: Array<{
    path: string
    text?: string
    des?: string
    viewId?: string
    className?: string
    centerX?: number
    centerY?: number
  }>
}

/**
 * 页面摘要：统计 + 少量样例，供 Agent 快速了解当前页
 */
export function buildPageSummary(
  root: NodeTree | null | undefined,
  screenWidth: number,
  screenHeight: number,
  sampleLimit = 15,
): PageSummary {
  const flat = flattenNodes(root)
  const texts: string[] = []
  const viewIds: string[] = []
  const clickable: PageSummary['sampleClickable'] = []

  let nodesWithText = 0
  let nodesWithViewId = 0
  let clickableNodes = 0

  for (const n of flat) {
    if (n.text) {
      nodesWithText++
      if (texts.length < sampleLimit) texts.push(n.text)
    }
    if (n.viewId) {
      nodesWithViewId++
      if (viewIds.length < sampleLimit) viewIds.push(n.viewId)
    }
    if (n.isClickable) {
      clickableNodes++
      if (clickable.length < sampleLimit) {
        clickable.push({
          path: n.path,
          text: n.text,
          des: n.des,
          viewId: n.viewId,
          className: n.className,
          centerX: n.centerX,
          centerY: n.centerY,
        })
      }
    }
  }

  return {
    packageName: flat[0]?.packageName ?? null,
    screenWidth,
    screenHeight,
    totalNodes: flat.length,
    nodesWithText,
    nodesWithViewId,
    clickableNodes,
    sampleTexts: texts,
    sampleViewIds: [...new Set(viewIds)],
    sampleClickable: clickable,
  }
}

/**
 * 按 path 取子树（path 形如 "0/1/2"）
 */
export function getNodeByPath(
  root: NodeTree | null | undefined,
  path: string,
): AnnotatedNode | null {
  const annotated = annotatePaths(root)
  if (!annotated) return null

  const parts = path
    .trim()
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean)
  if (!parts.length) return annotated

  // 允许 "0/..." 或从根相对路径
  let idx = 0
  let current: AnnotatedNode = annotated
  if (parts[0] === '0') {
    idx = 1
  }

  for (; idx < parts.length; idx++) {
    const i = Number(parts[idx])
    if (!Number.isInteger(i) || i < 0) return null
    const kids = current.children ?? []
    if (i >= kids.length) return null
    current = kids[i]!
  }
  return current
}

/**
 * 限制子树深度（depth=0 仅自身）
 */
export function limitDepth(node: NodeTree, maxDepth: number): NodeTree {
  if (maxDepth <= 0) {
    const { children: _c, ...rest } = node
    return { ...rest, children: [] }
  }
  const kids = Array.isArray(node.children) ? node.children : []
  return {
    ...node,
    children: kids.map((c) => limitDepth(c, maxDepth - 1)),
  }
}

export type SubtreeResult = {
  path: string
  nodes: SlimNode | NodeTree | null
}

/**
 * 按 path 或首个匹配 viewId 取子树
 */
export function getSubtree(
  root: NodeTree | null | undefined,
  options: {
    path?: string
    viewId?: string
    maxDepth?: number
    mode?: 'slim' | 'raw'
  },
): SubtreeResult | null {
  let target: AnnotatedNode | null = null

  if (options.path) {
    target = getNodeByPath(root, options.path)
  } else if (options.viewId) {
    const annotated = annotatePaths(root)
    if (!annotated) return null
    const walk = (node: AnnotatedNode): AnnotatedNode | null => {
      if (str(node.viewId) === options.viewId) return node
      for (const child of node.children ?? []) {
        const hit = walk(child)
        if (hit) return hit
      }
      return null
    }
    target = walk(annotated)
  }

  if (!target) return null

  const maxDepth = options.maxDepth ?? 6
  const clipped = limitDepth(target, maxDepth)
  const mode = options.mode ?? 'slim'

  if (mode === 'raw') {
    return { path: target.path, nodes: clipped }
  }

  // slim：先剪枝再 slim；子树根不跳过 prune（用户要的就是这块区域）
  const slim = pruneAndSlimTree(clipped, { includePath: false })
  // 附带 path 在外层；节点内不再强制 path
  return {
    path: target.path,
    nodes: slim ?? slimNode(clipped),
  }
}
