/**
 * 节点采集入口：一律经 assists-server 云端中继
 */

import type { PngSize } from '../utils/png-size.js'
import type { NodeTree } from '../utils/node-fields.js'
import {
  cloudCaptureCurrentPage,
  cloudCaptureCurrentPageWithImage,
  cloudExecuteJs,
  cloudFetchPluginLogs,
} from './cloud-node-service.js'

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

/**
 * 解析服务根地址：云端中继固定标记；不支持 baseUrl 覆盖
 */
export function resolveBaseUrl(override?: string | null): string {
  if (override?.trim()) {
    throw new Error(
      'baseUrl override is not supported. Use connect_device to select the active cloud device.',
    )
  }
  return 'cloud://relay'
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
 * 经云端中继在设备浮窗 Runner 中执行 JS
 */
export async function executeJs(
  _baseUrl: string,
  request: ExecuteJsRequest,
): Promise<ExecuteJsResponse> {
  return cloudExecuteJs(request)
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
 * 经云端中继列出或读取插件日志
 */
export async function fetchPluginLogs(
  _baseUrl: string,
  request: FetchPluginLogsRequest = {},
): Promise<PluginLogsResponse> {
  return cloudFetchPluginLogs(request)
}

/**
 * 完整采集：当前页节点树 + 截图宽高
 */
export async function captureCurrentPage(
  _baseUrl: string,
  scope: NodeLookupScope = 'active_window',
): Promise<CaptureResult> {
  return cloudCaptureCurrentPage(scope)
}

/**
 * 完整采集：节点树 + 截图宽高 + PNG 字节
 */
export async function captureCurrentPageWithImage(
  _baseUrl: string,
  scope: NodeLookupScope = 'active_window',
): Promise<CaptureWithImageResult> {
  return cloudCaptureCurrentPageWithImage(scope)
}
