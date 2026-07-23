/**
 * 发现编排：mDNS 优先，无结果时 HTTP 扫网兜底
 */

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

  let mdnsDevices: DeviceInfo[] = []
  if (mdnsProvider) {
    try {
      mdnsDevices = await mdnsProvider.discover(signal)
    } catch {
      mdnsDevices = []
    }
  }

  if (mdnsDevices.length > 0 && !options?.forceHttpFallback) {
    return mergeDevices(mdnsDevices)
  }

  let httpDevices: DeviceInfo[] = []
  if (httpProvider) {
    try {
      httpDevices = await httpProvider.discover(signal)
    } catch {
      httpDevices = []
    }
  }

  return mergeDevices([...mdnsDevices, ...httpDevices])
}
