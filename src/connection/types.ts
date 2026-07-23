/**
 * MCP Companion 连接相关类型（与 Android 端语义对齐）
 */

export const MCP_PROTOCOL_VERSION = 1
export const MCP_SERVICE_TYPE = 'assists-mcp'
export const MCP_DEFAULT_PORT = 8888
export const MCP_INFO_PATH = '/api/mcp/info'
export const MCP_WS_PATH = '/ws/mcp'

export type ConnectionState =
  | 'disconnected'
  | 'scanning'
  | 'discovered'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed'

export type DiscoverySource = 'mdns' | 'http' | 'manual' | 'stored'

export type DeviceInfo = {
  deviceId: string
  deviceName: string
  host: string
  port: number
  baseUrl: string
  protocolVersion?: number
  discoverySource?: DiscoverySource
}

export type ConnectionStatusPayload = {
  state: ConnectionState
  deviceId?: string | null
  deviceName?: string | null
  message?: string | null
  baseUrl?: string | null
}

export type McpInfoResponse = {
  deviceId: string
  deviceName: string
  port: number
  protocolVersion?: number
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

export function buildBaseUrl(host: string, port: number): string {
  return normalizeBaseUrl(`http://${host}:${port}`)
}
