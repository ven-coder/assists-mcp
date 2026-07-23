/**
 * mDNS / Bonjour 发现（优先）
 */

import Bonjour from 'bonjour-service'
import { probeDevice } from '../mcp-info.js'
import { MCP_DEFAULT_PORT, MCP_SERVICE_TYPE, type DeviceInfo } from '../types.js'
import type { DiscoveryProvider } from './types.js'

const MDNS_WAIT_MS = 2000

export class MdnsDiscovery implements DiscoveryProvider {
  readonly name = 'mdns' as const

  async discover(signal?: AbortSignal): Promise<DeviceInfo[]> {
    if (signal?.aborted) return []

    const bonjour = new Bonjour()
    const found = new Map<string, DeviceInfo>()

    return new Promise<DeviceInfo[]>((resolve) => {
      let settled = false
      const finish = async () => {
        if (settled) return
        settled = true
        try {
          browser.stop()
        } catch {
          // ignore
        }
        try {
          bonjour.destroy()
        } catch {
          // ignore
        }
        resolve([...found.values()])
      }

      const onAbort = () => {
        void finish()
      }
      signal?.addEventListener('abort', onAbort)

      let browser: ReturnType<Bonjour['find']>
      try {
        browser = bonjour.find({ type: MCP_SERVICE_TYPE })
      } catch {
        signal?.removeEventListener('abort', onAbort)
        try {
          bonjour.destroy()
        } catch {
          // ignore
        }
        resolve([])
        return
      }

      browser.on('up', (service) => {
        void (async () => {
          const host =
            service.referer?.address ||
            (Array.isArray(service.addresses) ? service.addresses[0] : undefined) ||
            service.host
          if (!host || typeof host !== 'string') return
          // 跳过 IPv6 字面量简化处理
          if (host.includes(':') && !host.includes('.')) return
          const port =
            typeof service.port === 'number' && service.port > 0
              ? service.port
              : MCP_DEFAULT_PORT
          const device = await probeDevice(host, port, 'mdns', signal)
          if (device) {
            found.set(device.deviceId, device)
          }
        })()
      })

      setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        void finish()
      }, MDNS_WAIT_MS)
    })
  }
}
