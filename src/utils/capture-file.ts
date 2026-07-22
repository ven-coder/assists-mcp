/**
 * 截图落盘与节点定位辅助
 */

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { NodeTree } from './node-fields.js'
import {
  annotatePaths,
  getNodeByPath,
  type AnnotatedNode,
} from './node-query.js'

export const DEFAULT_CAPTURE_DIR = path.join(os.tmpdir(), 'assists-mcp-captures')

export async function savePngFile(
  pngBytes: Uint8Array,
  fileName: string,
  outputDir?: string,
): Promise<string> {
  const dir = outputDir?.trim() || DEFAULT_CAPTURE_DIR
  await fs.mkdir(dir, { recursive: true })
  const filePath = path.join(dir, fileName)
  await fs.writeFile(filePath, pngBytes)
  return filePath
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/**
 * 按 path / 精确 viewId / 精确 text 定位节点（优先 path）
 */
export function resolveTargetNode(
  root: NodeTree,
  options: { path?: string; viewId?: string; text?: string },
): AnnotatedNode {
  if (options.path?.trim()) {
    const hit = getNodeByPath(root, options.path.trim())
    if (!hit) throw new Error(`Node not found for path: ${options.path}`)
    return hit
  }

  const annotated = annotatePaths(root)
  if (!annotated) throw new Error('Empty node tree')

  if (options.viewId?.trim()) {
    const viewId = options.viewId.trim()
    const walk = (node: AnnotatedNode): AnnotatedNode | null => {
      if (str(node.viewId) === viewId) return node
      for (const child of node.children ?? []) {
        const found = walk(child)
        if (found) return found
      }
      return null
    }
    const hit = walk(annotated)
    if (!hit) throw new Error(`Node not found for viewId: ${viewId}`)
    return hit
  }

  if (options.text?.trim()) {
    const text = options.text.trim()
    const walk = (node: AnnotatedNode): AnnotatedNode | null => {
      if (str(node.text) === text) return node
      for (const child of node.children ?? []) {
        const found = walk(child)
        if (found) return found
      }
      return null
    }
    const hit = walk(annotated)
    if (!hit) throw new Error(`Node not found for text: ${text}`)
    return hit
  }

  throw new Error('Provide path, viewId, or text to locate the node')
}
