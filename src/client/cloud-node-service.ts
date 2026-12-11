/**
 * 节点采集：经 assists-server relay 转发至激活设备
 */

import { readPngSize, type PngSize } from '../utils/png-size.js'
import type { NodeTree } from '../utils/node-fields.js'
import { relayRpc } from '../cloud/cloud-relay.js'
import { isLocalMode } from '../config.js'
import type {
  CaptureResult,
  CaptureWithImageResult,
  DataPaths,
  ExecuteJsRequest,
  ExecuteJsResponse,
  FetchJsRunLogsRequest,
  FetchPluginLogsRequest,
  RunningPluginResponse,
  InstallLanPluginRequest,
  InstallLanPluginResponse,
  JsRunLogsResponse,
  ListPluginsResponse,
  NodeLookupScope,
  PluginLogsResponse,
  RunPluginRequest,
  RunPluginResponse,
  StopPluginRequest,
  StopPluginResponse,
} from './node-service.js'

/** 采集失败重试次数（含首次） */
const CAPTURE_ATTEMPTS = 3
/** 重试间隔基数（毫秒），指数退避 */
const CAPTURE_RETRY_BASE_MS = 200

/** 进程内按设备串行：避免同一台手机上并行采集互相踩 capture 文件，不同手机可并行。 */
const captureChains = new Map<string, Promise<unknown>>()

async function withCaptureLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = captureChains.get(key) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  const marker = run.catch(() => undefined)
  captureChains.set(key, marker)
  try {
    return await run
  } finally {
    if (captureChains.get(key) === marker) captureChains.delete(key)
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
    /No data available/i.test(msg) ||
    /RPC timeout/i.test(msg)
  )
}

function decodeImagePayload(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) {
    return data
  }
  if (typeof data === 'string') {
    return Uint8Array.from(Buffer.from(data, 'base64'))
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>
    if (typeof obj.base64 === 'string') {
      return Uint8Array.from(Buffer.from(obj.base64, 'base64'))
    }
    if (typeof obj.data === 'string') {
      return Uint8Array.from(Buffer.from(obj.data, 'base64'))
    }
    if (Array.isArray(obj.bytes)) {
      return Uint8Array.from(obj.bytes as number[])
    }
  }
  throw new Error('Unexpected image payload from cloud relay')
}

export async function cloudFetchDataPaths(
  scope: NodeLookupScope = 'active_window',
  device?: string,
): Promise<DataPaths> {
  return relayRpc<DataPaths>('get_data_paths', { scope }, device)
}

export async function cloudFetchTextData(path: string): Promise<NodeTree> {
  const data = await relayRpc<unknown>('get_text', { path })
  // 平台端可能返回 JSON 字符串或已解析对象
  if (typeof data === 'string') {
    return JSON.parse(data) as NodeTree
  }
  if (data && typeof data === 'object') {
    return data as NodeTree
  }
  throw new Error('Unexpected text payload from cloud relay')
}

export async function cloudFetchImageBytes(path: string): Promise<Uint8Array> {
  const data = await relayRpc<unknown>('get_image', { path })
  return decodeImagePayload(data)
}

async function captureCurrentPageWithImageOnce(
  scope: NodeLookupScope,
  device?: string,
): Promise<CaptureWithImageResult> {
  if (isLocalMode()) {
    const data = await relayRpc<{ nodes: NodeTree | string; image: unknown; scope?: string }>('capture_page', { scope }, device)
    const image = decodeImagePayload(data.image)
    const nodes = typeof data.nodes === 'string' ? JSON.parse(data.nodes) as NodeTree : data.nodes
    return { nodes, image, screen: readPngSize(image), scope: data.scope || scope }
  }
  const dataPaths = await cloudFetchDataPaths(scope, device)

  if (!dataPaths.textPath || !dataPaths.imagePath) {
    const hint =
      dataPaths.message ||
      'No data available. Check Accessibility Service and active cloud device.'
    throw new Error(hint)
  }

  const nodes = await cloudFetchTextData(dataPaths.textPath)
  const image = await cloudFetchImageBytes(dataPaths.imagePath)
  const screen = readPngSize(image)

  return {
    nodes,
    screen,
    scope: dataPaths.scope || scope,
    image,
  }
}

export async function cloudCaptureCurrentPageWithImage(
  scope: NodeLookupScope = 'active_window',
  device?: string,
): Promise<CaptureWithImageResult> {
  return withCaptureLock(device?.trim().toLowerCase() || 'default', async () => {
    let lastError: unknown
    for (let attempt = 1; attempt <= CAPTURE_ATTEMPTS; attempt++) {
      try {
        return await captureCurrentPageWithImageOnce(scope, device)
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

export async function cloudCaptureCurrentPage(
  scope: NodeLookupScope = 'active_window',
  device?: string,
): Promise<CaptureResult> {
  const withImage = await cloudCaptureCurrentPageWithImage(scope, device)
  return {
    nodes: withImage.nodes,
    screen: withImage.screen,
    scope: withImage.scope,
  }
}

export async function cloudExecuteJs(
  request: ExecuteJsRequest,
  device?: string,
): Promise<ExecuteJsResponse> {
  return relayRpc<ExecuteJsResponse>('js_run', {
    code: request.code,
    timeoutMs: request.timeoutMs,
    autoClose: request.autoClose,
  }, device)
}

export async function cloudFetchPluginLogs(
  request: FetchPluginLogsRequest = {},
  device?: string,
): Promise<PluginLogsResponse> {
  return relayRpc<PluginLogsResponse>('plugin_logs', {
    packageName: request.packageName,
    fileName: request.fileName,
    maxChars: request.maxChars,
  }, device)
}

export async function cloudFetchJsRunLogs(
  request: FetchJsRunLogsRequest = {},
  device?: string,
): Promise<JsRunLogsResponse> {
  return relayRpc<JsRunLogsResponse>('js_run_logs', {
    date: request.date,
    from: request.fromTime,
    to: request.toTime,
    limit: request.limit,
    includeCode: request.includeCode,
  }, device)
}

export async function cloudInstallLanPlugin(
  request: InstallLanPluginRequest,
  device?: string,
): Promise<InstallLanPluginResponse> {
  return relayRpc<InstallLanPluginResponse>('plugin_install', {
    url: request.url,
  }, device)
}

export async function cloudListPlugins(device?: string): Promise<ListPluginsResponse> {
  return relayRpc<ListPluginsResponse>('plugin_list', undefined, device)
}

export async function cloudRunPlugin(
  request: RunPluginRequest,
  device?: string,
): Promise<RunPluginResponse> {
  return relayRpc<RunPluginResponse>('plugin_run', {
    packageName: request.packageName,
    url: request.url,
  }, device)
}

export async function cloudGetRunningPlugin(device?: string): Promise<RunningPluginResponse> {
  return relayRpc<RunningPluginResponse>('plugin_running', undefined, device)
}

export async function cloudStopPlugin(
  request: StopPluginRequest,
  device?: string,
): Promise<StopPluginResponse> {
  return relayRpc<StopPluginResponse>('plugin_stop', {
    packageName: request.packageName,
  }, device)
}

export async function cloudFetchImageSize(path: string): Promise<PngSize> {
  const bytes = await cloudFetchImageBytes(path)
  return readPngSize(bytes)
}
