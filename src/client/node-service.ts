/**
 * 节点采集入口：一律经 assists-server 云端中继
 */

import type { PngSize } from '../utils/png-size.js'
import type { NodeTree } from '../utils/node-fields.js'
import {
  cloudCaptureCurrentPage,
  cloudCaptureCurrentPageWithImage,
  cloudExecuteJs,
  cloudFetchJsRunLogs,
  cloudFetchPluginLogs,
  cloudGetRunningPlugin,
  cloudInstallLanPlugin,
  cloudListPlugins,
  cloudRunPlugin,
  cloudStopPlugin,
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
      'baseUrl override is not supported; use the configured device connection.',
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
  device?: string,
): Promise<ExecuteJsResponse> {
  return cloudExecuteJs(request, device)
}

export type FetchJsRunLogsRequest = {
  date?: string
  fromTime?: number
  toTime?: number
  limit?: number
  includeCode?: boolean
}

export type JsRunLogRecord = {
  id: string
  timestamp: number
  date: string
  receivedCode?: string
  executedCode?: string
  receivedCodeLength?: number
  executedCodeLength?: number
  ok: boolean
  result?: unknown
  error?: string
  code?: string
  timeoutMs?: number
  autoClose?: boolean
  elapsedMs?: number
}

export type JsRunLogsResponse = {
  total: number
  records: JsRunLogRecord[]
}

/**
 * 经云端中继读取设备上的 MCP JS 执行日志
 */
export async function fetchJsRunLogs(
  _baseUrl: string,
  request: FetchJsRunLogsRequest = {},
  device?: string,
): Promise<JsRunLogsResponse> {
  return cloudFetchJsRunLogs(request, device)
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
  device?: string,
): Promise<PluginLogsResponse> {
  return cloudFetchPluginLogs(request, device)
}

export type InstalledPluginSummary = {
  id?: string
  name?: string
  packageName?: string
  versionName?: string
  versionCode?: number
  description?: string
  path?: string
  index?: string
  indexInOverlay?: boolean
  needScreenCapture?: boolean
  icon?: string
  remote?: boolean
}

export type InstallLanPluginRequest = {
  url: string
}

export type InstallLanPluginResponse = {
  ok: boolean
  updated?: boolean
  plugin?: InstalledPluginSummary
  message?: string
}

export type ListPluginsResponse = {
  ok: boolean
  plugins: InstalledPluginSummary[]
}

export type RunPluginRequest = {
  packageName?: string
  url?: string
}

export type RunPluginResponse = {
  ok: boolean
  started?: boolean
  foregrounded?: boolean
  status?: string
  mode?: string
  plugin?: InstalledPluginSummary
  currentPlugin?: InstalledPluginSummary
  requestedPlugin?: InstalledPluginSummary
  message?: string
}

export type RunningPluginResponse = {
  ok: boolean
  running: boolean
  status: string
  plugin: (InstalledPluginSummary & { sessionId?: string; mode?: string; status?: string }) | null
}

export type StopPluginRequest = { packageName: string }

export type StopPluginResponse = {
  ok: boolean
  stopped: boolean
  status: string
  plugin?: InstalledPluginSummary | null
  message?: string
}

/** 经云端中继安装局域网插件配置 */
export async function installLanPlugin(
  request: InstallLanPluginRequest,
  device?: string,
): Promise<InstallLanPluginResponse> {
  return cloudInstallLanPlugin(request, device)
}

/** 经云端中继列出已安装插件 */
export async function listPlugins(device?: string): Promise<ListPluginsResponse> {
  return cloudListPlugins(device)
}

/** 经云端中继运行已安装插件 */
export async function runPlugin(
  request: RunPluginRequest,
  device?: string,
): Promise<RunPluginResponse> {
  return cloudRunPlugin(request, device)
}

/** 经云端中继查询当前运行插件 */
export async function getRunningPlugin(device?: string): Promise<RunningPluginResponse> {
  return cloudGetRunningPlugin(device)
}

/** 经云端中继停止当前插件（需匹配 packageName） */
export async function stopPlugin(
  request: StopPluginRequest,
  device?: string,
): Promise<StopPluginResponse> {
  return cloudStopPlugin(request, device)
}

/**
 * 完整采集：当前页节点树 + 截图宽高
 */
export async function captureCurrentPage(
  _baseUrl: string,
  scope: NodeLookupScope = 'active_window',
  device?: string,
): Promise<CaptureResult> {
  return cloudCaptureCurrentPage(scope, device)
}

/**
 * 完整采集：节点树 + 截图宽高 + PNG 字节
 */
export async function captureCurrentPageWithImage(
  _baseUrl: string,
  scope: NodeLookupScope = 'active_window',
  device?: string,
): Promise<CaptureWithImageResult> {
  return cloudCaptureCurrentPageWithImage(scope, device)
}
