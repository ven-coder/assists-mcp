/**
 * 发现编排：mDNS 与 HTTP 并行扫完后合并返回（不提前结束）
 */

import { loadLastDevice } from '../device-store.js'
import { probeDevice } from '../mcp-info.js'
import type { DeviceInfo } from '../types.js'
import { LanHttpDiscovery } from './lan-scanner.js'
import { MdnsDiscovery } from './mdns-discovery.js'
import type { DiscoveryProvider } from './types.js'

function mergeDevices(devices: DeviceInfo[]): DeviceInfo[] {
  const byId = new Map<string, DeviceInfo>()
  for (const device of devices) {
    const key = device.deviceId || `${device.host}:${device.port}`
    const existing = byId.get(key)
    if (!existing) {
      byId.set(key, device)
      continue
    }
    // 优先保留 mdns 来源标注
    if (existing.discoverySource !== 'mdns' && device.discoverySource === 'mdns') {
      byId.set(key, device)
    }
  }
  return [...byId.values()]
}

async function probeLastDevice(signal?: AbortSignal): Promise<DeviceInfo | null> {
  try {
    const last = await loadLastDevice()
    if (!last || signal?.aborted) return null
    return await probeDevice(last.host, last.port, 'stored', signal, 800)
  } catch {
    return null
  }
}

export async function discoverDevices(options?: {
  forceHttpFallback?: boolean
  signal?: AbortSignal
  providers?: DiscoveryProvider[]
}): Promise<DeviceInfo[]> {
  const signal = options?.signal
  const mdns = new MdnsDiscovery()
  const http = new LanHttpDiscovery()
  const providers = options?.providers ?? [mdns, http]

  const mdnsProvider = providers.find((p) => p.name === 'mdns')
  const httpProvider = providers.find((p) => p.name === 'http')

  // mDNS、上次设备、HTTP 全网扫并行；等全部结束后再合并（不扫到一台就返回）
  const [mdnsDevices, last, httpDevices] = await Promise.all([
    mdnsProvider ? mdnsProvider.discover(signal).catch(() => []) : Promise.resolve([]),
    probeLastDevice(signal),
    httpProvider ? httpProvider.discover(signal).catch(() => []) : Promise.resolve([]),
  ])

  return mergeDevices([
    ...mdnsDevices,
    ...(last ? [last] : []),
    ...httpDevices,
  ])
}
