/**
 * assistsx_platform 节点分析服务 HTTP 客户端
 * 对齐 ais-node-view：data-paths → text / image
 */

import { readPngSize, type PngSize } from '../utils/png-size.js'
import type { NodeTree } from '../utils/node-fields.js'

export const DEFAULT_NODE_SERVICE_URL = 'http://127.0.0.1:8888'

export type NodeLookupScope = 'active_window' | 'all_windows'

export type DataPaths = {
  imagePath: string
  textPath: string
  scope?: string
  message?: string
}

export type CaptureResult = {
  nodes: NodeTree
  screen: PngSize
  scope: string
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

/**
 * 解析服务根地址：优先参数，其次环境变量，最后默认本机 8888
 */
export function resolveBaseUrl(override?: string | null): string {
  const fromEnv = process.env.ASSISTS_NODE_SERVICE_URL?.trim()
  const raw = (override?.trim() || fromEnv || DEFAULT_NODE_SERVICE_URL).trim()
  return normalizeBaseUrl(raw)
}

async function fetchJson<T>(url: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(url)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Failed to reach node service at ${url}. ` +
        `Ensure AssistsX "Node Analysis Service" is running and the device is reachable. (${msg})`,
    )
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `Node service HTTP ${response.status} for ${url}${body ? `: ${body}` : ''}`,
    )
  }

  return (await response.json()) as T
}

async function fetchBinary(url: string): Promise<ArrayBuffer> {
  let response: Response
  try {
    response = await fetch(url)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Failed to fetch image from node service at ${url}. (${msg})`,
    )
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `Node service HTTP ${response.status} for ${url}${body ? `: ${body}` : ''}`,
    )
  }

  return await response.arrayBuffer()
}

/**
 * GET /api/data-paths — 触发截图并写出节点 JSON，返回设备侧路径
 */
export async function fetchDataPaths(
  baseUrl: string,
  scope: NodeLookupScope = 'active_window',
): Promise<DataPaths> {
  const url = `${normalizeBaseUrl(baseUrl)}/api/data-paths?scope=${encodeURIComponent(scope)}`
  return fetchJson<DataPaths>(url)
}

/**
 * GET /api/text?path= — 读取节点树 JSON
 */
export async function fetchTextData(
  baseUrl: string,
  path: string,
): Promise<NodeTree> {
  const url = `${normalizeBaseUrl(baseUrl)}/api/text?path=${encodeURIComponent(path)}`
  return fetchJson<NodeTree>(url)
}

/**
 * GET /api/image?path= — 读取截图并解析宽高
 */
export async function fetchImageSize(
  baseUrl: string,
  path: string,
): Promise<PngSize> {
  const url = `${normalizeBaseUrl(baseUrl)}/api/image?path=${encodeURIComponent(path)}`
  const buffer = await fetchBinary(url)
  return readPngSize(buffer)
}

/**
 * 完整采集：当前页节点树 + 截图宽高
 */
export async function captureCurrentPage(
  baseUrl: string,
  scope: NodeLookupScope = 'active_window',
): Promise<CaptureResult> {
  const dataPaths = await fetchDataPaths(baseUrl, scope)

  if (!dataPaths.textPath || !dataPaths.imagePath) {
    const hint =
      dataPaths.message ||
      'No data available. Check Accessibility Service and Node Analysis Service.'
    throw new Error(hint)
  }

  const [nodes, screen] = await Promise.all([
    fetchTextData(baseUrl, dataPaths.textPath),
    fetchImageSize(baseUrl, dataPaths.imagePath),
  ])

  return {
    nodes,
    screen,
    scope: dataPaths.scope || scope,
  }
}
