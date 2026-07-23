/**
 * 拉取 /api/mcp/info
 */

import {
  MCP_INFO_PATH,
  buildBaseUrl,
  normalizeBaseUrl,
  type DeviceInfo,
  type DiscoverySource,
  type McpInfoResponse,
} from './types.js'

const INFO_TIMEOUT_MS = 3000

/** 手机端已关闭 MCP「允许被发现」（Companion 仍在线但 /api/mcp/info 返回 404） */
export class McpDiscoverableOffError extends Error {
  constructor(message = 'MCP discoverable is disabled on the phone') {
    super(message)
    this.name = 'McpDiscoverableOffError'
  }
}

export function isMcpDiscoverableOff(err: unknown): boolean {
  return err instanceof McpDiscoverableOffError
}

export async function fetchMcpInfo(
  baseUrl: string,
  signal?: AbortSignal,
  timeoutMs: number = INFO_TIMEOUT_MS,
): Promise<McpInfoResponse> {
  const url = `${normalizeBaseUrl(baseUrl)}${MCP_INFO_PATH}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (response.status === 404) {
      throw new McpDiscoverableOffError()
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }
    const data = (await response.json()) as McpInfoResponse
    if (!data?.deviceId || !data?.deviceName) {
      throw new Error('Invalid mcp info payload')
    }
    return data
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export async function probeDevice(
  host: string,
  port: number,
  discoverySource: DiscoverySource,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<DeviceInfo | null> {
  const baseUrl = buildBaseUrl(host, port)
  try {
    const info = await fetchMcpInfo(baseUrl, signal, timeoutMs)
    return {
      deviceId: info.deviceId,
      deviceName: info.deviceName,
      host,
      port: info.port || port,
      baseUrl: buildBaseUrl(host, info.port || port),
      protocolVersion: info.protocolVersion,
      discoverySource,
    }
  } catch {
    return null
  }
}
