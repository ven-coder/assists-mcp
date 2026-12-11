/**
 * 局域网通告：mDNS（首选）+ UDP 广播（兜底）。
 *
 * 手机只需要发现「有哪台电脑、端口多少」，端口占用漂移由载荷/ TXT 里的实际值决定，
 * 因此这里不要求固定端口。
 */

import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import { hostname, networkInterfaces } from 'node:os'
import { Bonjour } from 'bonjour-service'
import { PACKAGE_VERSION } from '../config.js'
import { logEvent } from '../utils/file-logger.js'
import { logLocalMcp } from '../utils/local-mcp-logger.js'
import { DISCOVERY_UDP_PORT, MDNS_SERVICE } from './paths.js'

const BROADCAST_INTERVAL_MS = 2_000

type AdvertiseOptions = {
  lanPort: number
  mcpPort: number
  transport: string
  hosts: string[]
  computerId: string
  computerName: string
}

type BroadcastPayload = {
  v: 1
  app: 'assists-mcp'
  name: string
  computerId: string
  version: string
  port: number
  mcpPort: number
  transport: string
  hosts: string[]
}

function broadcastAddresses(): string[] {
  const addresses = new Set<string>(['255.255.255.255'])
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (/^(lo|gif|stf|anpi|utun|awdl|llw|ipsec|vnic)/i.test(name)) continue
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue
      if (info.address.startsWith('169.254.') || info.address.startsWith('127.')) continue
      const [a, b, c] = info.address.split('.')
      addresses.add(`${a}.${b}.${c}.255`)
    }
  }
  return [...addresses]
}

function startUdp(payload: Omit<BroadcastPayload, 'v' | 'app' | 'name' | 'version' | 'computerId'>, computerId: string, computerName: string): () => void {
  const socket: UdpSocket = createSocket({ type: 'udp4', reuseAddr: true })
  socket.on('error', (error) => {
    logEvent('discovery_udp_error', { message: error.message })
    logLocalMcp('discovery_udp_error', { message: error.message })
  })
  socket.bind(() => {
    try { socket.setBroadcast(true) } catch { /* 某些系统需要先 bind */ }
  })
  const message = Buffer.from(JSON.stringify({
    v: 1,
    app: 'assists-mcp',
    name: computerName.slice(0, 80),
    computerId,
    version: PACKAGE_VERSION,
    ...payload,
  } satisfies BroadcastPayload))
  const timer = setInterval(() => {
    for (const address of broadcastAddresses()) {
      socket.send(message, DISCOVERY_UDP_PORT, address, (error) => {
        if (error && (error as NodeJS.ErrnoException).code !== 'ENETUNREACH') {
          logEvent('discovery_udp_send_failed', { address, message: error.message })
          logLocalMcp('discovery_udp_send_failed', { address, message: error.message })
        }
      })
    }
  }, BROADCAST_INTERVAL_MS)
  timer.unref()

  return () => {
    clearInterval(timer)
    try { socket.close() } catch { /* 已关闭 */ }
  }
}

function startMdns(options: AdvertiseOptions): () => void {
  if (process.env.ASSISTS_MCP_MDNS === '0') return () => undefined
  try {
    const bonjour = new Bonjour()
    const instance = `${hostname().slice(0, 40) || 'assists'}-${process.pid}`
    const service = bonjour.publish({
      name: instance,
      type: MDNS_SERVICE,
      port: options.lanPort,
      txt: {
        v: '1',
        computerId: options.computerId,
        mcpPort: String(options.mcpPort),
        transport: options.transport,
        hosts: options.hosts.join(','),
      },
    })
    service.on('error', (error: Error) => {
      logEvent('discovery_mdns_error', { message: error.message })
      logLocalMcp('discovery_mdns_error', { message: error.message })
    })
    logEvent('discovery_mdns_published', { name: instance, port: options.lanPort })
    logLocalMcp('discovery_mdns_published', { name: instance, port: options.lanPort, mcpPort: options.mcpPort, hosts: options.hosts })
    return () => {
      try {
        service.stop(() => bonjour.destroy())
      } catch {
        try { bonjour.destroy() } catch { /* 已销毁 */ }
      }
    }
  } catch (error) {
    logEvent('discovery_mdns_failed', { message: error instanceof Error ? error.message : String(error) })
    logLocalMcp('discovery_mdns_failed', { message: error instanceof Error ? error.message : String(error) })
    return () => undefined
  }
}

/** 启动通告，返回停止函数。 */
export function startDiscovery(options: AdvertiseOptions): () => void {
  const stopUdp = startUdp({
    port: options.lanPort,
    mcpPort: options.mcpPort,
    transport: options.transport,
    hosts: options.hosts,
  }, options.computerId, options.computerName)
  const stopMdns = startMdns(options)
  return () => {
    stopUdp()
    stopMdns()
  }
}
