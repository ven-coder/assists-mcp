/**
 * 局域网 HTTP 网段扫描（mDNS 兜底）
 */

import { networkInterfaces } from 'node:os'
import { probeDevice } from '../mcp-info.js'
import { MCP_DEFAULT_PORT, type DeviceInfo } from '../types.js'
import type { DiscoveryProvider } from './types.js'

const CONCURRENCY = 64
const DEFAULT_PORT = MCP_DEFAULT_PORT
/** 扫网探活用短超时，避免整段 254 主机被长超时拖死 */
const HTTP_PROBE_TIMEOUT_MS = 500

function listSubnetPrefixes(): string[] {
  const prefixes = new Set<string>()
  const ifaces = networkInterfaces()
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue
    for (const entry of entries) {
      if (entry.internal) continue
      const family = entry.family as string | number
      const isV4 = family === 'IPv4' || family === 4
      if (!isV4) continue
      const parts = entry.address.split('.')
      if (parts.length !== 4) continue
      prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`)
    }
  }
  return [...prefixes]
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R | null>,
  signal?: AbortSignal,
): Promise<R[]> {
  const results: R[] = []
  let index = 0

  async function worker(): Promise<void> {
    while (index < items.length) {
      if (signal?.aborted) return
      const current = items[index++]
      const value = await fn(current)
      if (value != null) results.push(value)
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => worker(),
  )
  await Promise.all(workers)
  return results
}

export class LanHttpDiscovery implements DiscoveryProvider {
  readonly name = 'http' as const

  async discover(signal?: AbortSignal): Promise<DeviceInfo[]> {
    const prefixes = listSubnetPrefixes()
    if (prefixes.length === 0) return []

    const hosts: string[] = []
    for (const prefix of prefixes) {
      for (let i = 1; i <= 254; i++) {
        hosts.push(`${prefix}.${i}`)
      }
    }

    return mapPool(
      hosts,
      CONCURRENCY,
      async (host) =>
        probeDevice(host, DEFAULT_PORT, 'http', signal, HTTP_PROBE_TIMEOUT_MS),
      signal,
    )
  }
}
