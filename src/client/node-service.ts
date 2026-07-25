/**
 * assistsx_platform 节点分析服务 HTTP 客户端
 * 对齐 ais-node-view：data-paths → text / image
 */

import { readPngSize, type PngSize } from '../utils/png-size.js'
import type { NodeTree } from '../utils/node-fields.js'
import { connectionManager } from '../connection/connection-manager.js'
import { isCloudMode } from '../config.js'
import {
  cloudCaptureCurrentPage,
  cloudCaptureCurrentPageWithImage,
  cloudExecuteJs,
  cloudFetchPluginLogs,
} from './cloud-node-service.js'

export const DEFAULT_NODE_SERVICE_URL = 'http://127.0.0.1:8888'

/** 采集失败重试次数（含首次） */
const CAPTURE_ATTEMPTS = 3
/** 重试间隔基数（毫秒），指数退避 */
const CAPTURE_RETRY_BASE_MS = 200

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

export type CaptureWithImageResult = CaptureResult & {
  /** 同一次 capture 的截图 PNG 原始字节 */
  image: Uint8Array
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

/**
 * 解析服务根地址：
 * 工具 baseUrl → ConnectionManager 已连接设备 → 环境变量 → 默认本机 8888
 */
export function resolveBaseUrl(override?: string | null): string {
  if (isCloudMode()) {
    if (override?.trim()) {
      throw new Error(
        'baseUrl override is not supported in cloud mode. Use connect_device to select the active cloud device.',
      )
    }
    return 'cloud://relay'
  }
  if (override?.trim()) {
    return normalizeBaseUrl(override.trim())
  }
  const fromManager = connectionManager.resolveConnectedBaseUrl()
  if (fromManager) {
    return fromManager
  }
  const fromEnv = process.env.ASSISTS_NODE_SERVICE_URL?.trim()
  const raw = (fromEnv || DEFAULT_NODE_SERVICE_URL).trim()
  return normalizeBaseUrl(raw)
}

/** 进程内串行锁：避免 Agent 并行调用时互相踩 capture 文件 */
let captureChain: Promise<unknown> = Promise.resolve()

async function withCaptureLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = captureChain
  let release!: () => void
  captureChain = new Promise<void>((resolve) => {
    release = resolve
  })
  await prev.catch(() => undefined)
  try {
    return await fn()
  } finally {
    release()
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isRetryableCaptureError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return (
    /HTTP 404\b/i.test(msg) ||
    /not found/i.test(msg) ||
    /No data available/i.test(msg)
  )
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

export type ExecuteJsRequest = {
  code: string
  timeoutMs?: number
  autoClose?: boolean
}

export type ExecuteJsResponse = {
  ok: boolean
  result?: unknown
  error?: string
  code?: string
}

/**
 * POST /api/mcp/js-run — 在设备浮窗 Runner 中执行 JS
 */
export async function executeJs(
  baseUrl: string,
  request: ExecuteJsRequest,
): Promise<ExecuteJsResponse> {
  if (isCloudMode()) {
    return cloudExecuteJs(request)
  }
  const url = `${normalizeBaseUrl(baseUrl)}/api/mcp/js-run`

  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        code: request.code,
        timeoutMs: request.timeoutMs,
        autoClose: request.autoClose,
      }),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Failed to reach node service at ${url}. ` +
        `Ensure AssistsX Companion is running and MCP JS run is enabled. (${msg})`,
    )
  }

  const bodyText = await response.text().catch(() => '')
  let parsed: ExecuteJsResponse | null = null
  if (bodyText) {
    try {
      parsed = JSON.parse(bodyText) as ExecuteJsResponse
    } catch {
      parsed = null
    }
  }

  if (!response.ok) {
    const message =
      (parsed && typeof parsed === 'object' && 'message' in parsed
        ? String((parsed as { message?: string }).message)
        : '') ||
      parsed?.error ||
      bodyText ||
      response.statusText
    throw new Error(`Node service HTTP ${response.status} for ${url}: ${message}`)
  }

  if (!parsed || typeof parsed.ok !== 'boolean') {
    throw new Error(
      `Unexpected js-run response from ${url}${bodyText ? `: ${bodyText}` : ''}`,
    )
  }
  return parsed
}

export type FetchPluginLogsRequest = {
  packageName?: string
  fileName?: string
  maxChars?: number
}

export type PluginLogListItem = {
  packageName: string
  fileName: string
  exists: boolean
  length: number
}

export type PluginLogsListResponse = {
  runningPackageName: string | null
  plugins: PluginLogListItem[]
}

export type PluginLogsReadResponse = {
  packageName: string
  fileName: string
  path: string
  exists: boolean
  length: number
  truncated: boolean
  text: string
}

export type PluginLogsResponse = PluginLogsListResponse | PluginLogsReadResponse

/**
 * GET /api/mcp/plugin-logs — 列出或读取插件日志
 * 省略 packageName 时返回列表；指定则返回该插件日志文本
 */
export async function fetchPluginLogs(
  baseUrl: string,
  request: FetchPluginLogsRequest = {},
): Promise<PluginLogsResponse> {
  if (isCloudMode()) {
    return cloudFetchPluginLogs(request)
  }
  const params = new URLSearchParams()
  if (request.packageName?.trim()) {
    params.set('packageName', request.packageName.trim())
  }
  if (request.fileName?.trim()) {
    params.set('fileName', request.fileName.trim())
  }
  if (request.maxChars != null && Number.isFinite(request.maxChars)) {
    params.set('maxChars', String(Math.floor(request.maxChars)))
  }
  const qs = params.toString()
  const url =
    `${normalizeBaseUrl(baseUrl)}/api/mcp/plugin-logs` + (qs ? `?${qs}` : '')
  return fetchJson<PluginLogsResponse>(url)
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
 * GET /api/image?path= — 读取截图 PNG 字节
 */
export async function fetchImageBytes(
  baseUrl: string,
  path: string,
): Promise<Uint8Array> {
  const url = `${normalizeBaseUrl(baseUrl)}/api/image?path=${encodeURIComponent(path)}`
  const buffer = await fetchBinary(url)
  return new Uint8Array(buffer)
}

/**
 * GET /api/image?path= — 读取截图并解析宽高
 */
export async function fetchImageSize(
  baseUrl: string,
  path: string,
): Promise<PngSize> {
  const bytes = await fetchImageBytes(baseUrl, path)
  return readPngSize(bytes)
}

/**
 * 完整采集：当前页节点树 + 截图宽高
 */
export async function captureCurrentPage(
  baseUrl: string,
  scope: NodeLookupScope = 'active_window',
): Promise<CaptureResult> {
  if (isCloudMode()) {
    return cloudCaptureCurrentPage(scope)
  }
  const withImage = await captureCurrentPageWithImage(baseUrl, scope)
  return {
    nodes: withImage.nodes,
    screen: withImage.screen,
    scope: withImage.scope,
  }
}

/**
 * 单次采集（不加锁、不重试）
 */
async function captureCurrentPageWithImageOnce(
  baseUrl: string,
  scope: NodeLookupScope,
): Promise<CaptureWithImageResult> {
  const dataPaths = await fetchDataPaths(baseUrl, scope)

  if (!dataPaths.textPath || !dataPaths.imagePath) {
    const hint =
      dataPaths.message ||
      'No data available. Check Accessibility Service and Node Analysis Service.'
    throw new Error(hint)
  }

  // 先读 text 再读 image，缩短并发窗口（仍由外层锁保证全局串行）
  const nodes = await fetchTextData(baseUrl, dataPaths.textPath)
  const image = await fetchImageBytes(baseUrl, dataPaths.imagePath)
  const screen = readPngSize(image)

  return {
    nodes,
    screen,
    scope: dataPaths.scope || scope,
    image,
  }
}

/**
 * 完整采集：节点树 + 截图宽高 + PNG 字节（同一次 data-paths）
 * 进程内串行 + 404/文件缺失时短重试，避免 Agent 并行工具踩文件
 */
export async function captureCurrentPageWithImage(
  baseUrl: string,
  scope: NodeLookupScope = 'active_window',
): Promise<CaptureWithImageResult> {
  if (isCloudMode()) {
    return cloudCaptureCurrentPageWithImage(scope)
  }
  return withCaptureLock(async () => {
    let lastError: unknown
    for (let attempt = 1; attempt <= CAPTURE_ATTEMPTS; attempt++) {
      try {
        return await captureCurrentPageWithImageOnce(baseUrl, scope)
      } catch (err) {
        lastError = err
        if (attempt >= CAPTURE_ATTEMPTS || !isRetryableCaptureError(err)) {
          throw err
        }
        await sleep(CAPTURE_RETRY_BASE_MS * attempt)
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(String(lastError))
  })
}
