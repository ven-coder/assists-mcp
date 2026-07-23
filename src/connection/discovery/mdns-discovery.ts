/**
 * mDNS / Bonjour 发现（与 HTTP 扫网并行，固定窗口收齐结果）
 */

import Bonjour from 'bonjour-service'
import { probeDevice } from '../mcp-info.js'
import { MCP_DEFAULT_PORT, MCP_SERVICE_TYPE, type DeviceInfo } from '../types.js'
import type { DiscoveryProvider } from './types.js'

/** mDNS 收听窗口：与 HTTP 扫网并行，不必为「早返回」缩短 */
const MDNS_WAIT_MS = 2000
/** 发现阶段探活超时 */
const MDNS_PROBE_TIMEOUT_MS = 1200

export class MdnsDiscovery implements DiscoveryProvider {
  readonly name = 'mdns' as const

  async discover(signal?: AbortSignal): Promise<DeviceInfo[]> {
    if (signal?.aborted) return []

    const bonjour = new Bonjour()
    const found = new Map<string, DeviceInfo>()
    let pendingProbes = 0

    return new Promise<DeviceInfo[]>((resolve) => {
      let settled = false

      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort)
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
      }

      const finish = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve([...found.values()])
      }

      const onAbort = () => {
        finish()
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
        if (settled) return
        pendingProbes += 1
        void (async () => {
          try {
            const host =
              service.referer?.address ||
              (Array.isArray(service.addresses) ? service.addresses[0] : undefined) ||
              service.host
            if (!host || typeof host !== 'string') return
            if (host.includes(':') && !host.includes('.')) return
            const port =
              typeof service.port === 'number' && service.port > 0
                ? service.port
                : MCP_DEFAULT_PORT
            const device = await probeDevice(host, port, 'mdns', signal, MDNS_PROBE_TIMEOUT_MS)
            if (device && !settled) {
              found.set(device.deviceId, device)
            }
          } finally {
            pendingProbes -= 1
          }
        })()
      })

      setTimeout(() => {
        // 窗口结束：若仍有探活在飞，稍等再返回，避免漏设备
        const waitPending = () => {
          if (pendingProbes <= 0 || signal?.aborted) {
            finish()
            return
          }
          setTimeout(waitPending, 100)
        }
        // 最多再等一个探活超时
        setTimeout(finish, MDNS_PROBE_TIMEOUT_MS + 200)
        waitPending()
      }, MDNS_WAIT_MS)
    })
  }
}
