/**
 * 局域网通告：mDNS（首选）+ UDP 广播（兜底）。
 *
 * 手机只需要发现「有哪台电脑、端口多少」，端口占用漂移由载荷/ TXT 里的实际值决定，
 * 因此这里不要求固定端口。
 *
 * 广播载荷与 TXT 里的 hosts 必须按当前网络实时刷新：电脑换网/换 IP 后，
 * 长驻 daemon 如果继续广播启动时的旧地址，手机会连到不可达的旧 IP。
 */

import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import { hostname, networkInterfaces } from 'node:os'
import { Bonjour } from 'bonjour-service'
import { PACKAGE_VERSION } from '../config.js'
import { logEvent } from '../utils/file-logger.js'
import { logLocalMcp } from '../utils/local-mcp-logger.js'
import { DISCOVERY_UDP_PORT, MDNS_SERVICE } from './paths.js'
import { localIpv4Hosts } from './local-hosts.js'

const BROADCAST_INTERVAL_MS = 2_000
const MDNS_REFRESH_MS = 3_000

type AdvertiseOptions = {
  lanPort: number
  mcpPort: number
  transport: string
  computerId: string
  computerName: string
  getHosts?: () => string[]
  onHostsChanged?: (hosts: string[]) => void
}

export type BroadcastPayload = {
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

type BonjourInstance = InstanceType<typeof Bonjour>
type BonjourService = ReturnType<BonjourInstance['publish']>

function normalizeHosts(hosts: string[]): string[] {
  const result: string[] = []
  for (const host of hosts) {
    const trimmed = host.trim()
    if (trimmed && !result.includes(trimmed)) result.push(trimmed)
  }
  return result
}

/** 每次广播都按传入的当前 hosts 构造载荷，避免长驻进程固定使用启动时的地址。 */
export function buildBroadcastPayload(
  options: Pick<AdvertiseOptions, 'mcpPort' | 'transport' | 'computerId' | 'computerName'>,
  lanPort: number,
  hosts: string[],
): BroadcastPayload {
  return {
    v: 1,
    app: 'assists-mcp',
    name: options.computerName.slice(0, 80),
    computerId: options.computerId,
    version: PACKAGE_VERSION,
    port: lanPort,
    mcpPort: options.mcpPort,
    transport: options.transport,
    hosts: normalizeHosts(hosts),
  }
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

function startUdp(options: AdvertiseOptions, readHosts: () => string[]): () => void {
  const socket: UdpSocket = createSocket({ type: 'udp4', reuseAddr: true })
  socket.on('error', (error) => {
    logEvent('discovery_udp_error', { message: error.message })
    logLocalMcp('discovery_udp_error', { message: error.message })
  })
  socket.bind(() => {
    try { socket.setBroadcast(true) } catch { /* 某些系统需要先 bind */ }
  })
  const sendTick = (): void => {
    const hosts = readHosts()
    if (hosts.length === 0) return
    const message = Buffer.from(JSON.stringify(buildBroadcastPayload(options, options.lanPort, hosts)))
    for (const address of broadcastAddresses()) {
      socket.send(message, DISCOVERY_UDP_PORT, address, (error) => {
        if (error && (error as NodeJS.ErrnoException).code !== 'ENETUNREACH') {
          logEvent('discovery_udp_send_failed', { address, message: error.message })
          logLocalMcp('discovery_udp_send_failed', { address, message: error.message })
        }
      })
    }
  }
  const timer = setInterval(sendTick, BROADCAST_INTERVAL_MS)
  timer.unref()

  return () => {
    clearInterval(timer)
    try { socket.close() } catch { /* 已关闭 */ }
  }
}

function startMdns(options: AdvertiseOptions, readHosts: () => string[]): () => void {
  if (process.env.ASSISTS_MCP_MDNS === '0') return () => undefined
  let current: { bonjour: BonjourInstance; service: BonjourService } | undefined
  let publishedKey = ''

  const stopCurrent = (): void => {
    const active = current
    current = undefined
    if (!active) return
    try {
      active.service.stop(() => {
        try { active.bonjour.destroy() } catch { /* 已销毁 */ }
      })
    } catch {
      try { active.bonjour.destroy() } catch { /* 已销毁 */ }
    }
  }

  const publish = (hosts: string[]): void => {
    stopCurrent()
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
          hosts: hosts.join(','),
        },
      })
      service.on('error', (error: Error) => {
        logEvent('discovery_mdns_error', { message: error.message })
        logLocalMcp('discovery_mdns_error', { message: error.message })
      })
      current = { bonjour, service }
      publishedKey = hosts.join(',')
      logEvent('discovery_mdns_published', { name: instance, port: options.lanPort, hosts })
      logLocalMcp('discovery_mdns_published', {
        name: instance, port: options.lanPort, mcpPort: options.mcpPort, hosts,
      })
    } catch (error) {
      logEvent('discovery_mdns_failed', { message: error instanceof Error ? error.message : String(error) })
      logLocalMcp('discovery_mdns_failed', { message: error instanceof Error ? error.message : String(error) })
    }
  }

  publish(readHosts())
  const timer = setInterval(() => {
    const hosts = readHosts()
    const key = hosts.join(',')
    if (key === publishedKey) return
    publish(hosts)
    logEvent('discovery_mdns_republished', { port: options.lanPort, hosts })
    logLocalMcp('discovery_mdns_republished', { port: options.lanPort, hosts })
  }, MDNS_REFRESH_MS)
  timer.unref()

  return () => {
    clearInterval(timer)
    stopCurrent()
  }
}

/** 启动通告，返回停止函数。 */
export function startDiscovery(options: AdvertiseOptions): () => void {
  const getHosts = options.getHosts ?? localIpv4Hosts
  let hosts = normalizeHosts(getHosts())
  let hostsKey = hosts.join(',')
  const refreshHosts = (): string[] => {
    const next = normalizeHosts(getHosts())
    const nextKey = next.join(',')
    if (nextKey === hostsKey) return hosts
    hosts = next
    hostsKey = nextKey
    logEvent('discovery_hosts_changed', { hosts: next })
    logLocalMcp('discovery_hosts_changed', { hosts: next })
    try { options.onHostsChanged?.(next) } catch { /* 回调异常不影响发现 */ }
    return hosts
  }
  const stopUdp = startUdp(options, refreshHosts)
  const stopMdns = startMdns(options, refreshHosts)
  return () => {
    stopUdp()
    stopMdns()
  }
}
