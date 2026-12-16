#!/usr/bin/env node
/**
 * assists-mcp — AssistsX 云端中继 MCP Server（仅 Streamable HTTP）
 *
 * 本地模式支持两种入口：
 * - 常驻 daemon：多个 Agent 共享一条手机连接，手机可在局域网内发现并连接；
 * - 进程内直连（ASSISTS_MCP_DAEMON=0）：兼容旧行为，作为 daemon 起不来时的降级路径。
 */

import './load-env.js'
import { getAssistsServerUrl, setLocalMode, PACKAGE_VERSION, type LocalTransport } from './config.js'
import { startHttpTransport } from './transport/http-transport.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createAssistsMcpServer } from './create-mcp-server.js'
import { createMemoryAuthStore } from './auth/auth-store.js'
import { pairLocalDevice } from './client/local-pair.js'
import { registerLocalCleanup, setDaemonMode } from './client/local-lifecycle.js'
import { loadOrCreateLocalToken, startLocalHttpTransport } from './transport/local-http-transport.js'
import { logEvent } from './utils/file-logger.js'
import { logLocalMcp } from './utils/local-mcp-logger.js'
import { startLocalHeartbeat } from './client/local-heartbeat.js'
import { dedupePairedDevices, listPairedDevices } from './client/local-devices.js'
import { startWithPortFallback } from './daemon/ports.js'
import { acquireInstanceLock } from './daemon/instance-lock.js'
import {
  clearRegistry,
  probeDaemon,
  readHealthyRegistry,
  readRegistry,
  writeRegistry,
  type DaemonTransport,
} from './daemon/registry.js'
import { startStdioBridge } from './daemon/bridge.js'
import { localIpv4Hosts, startLanListener } from './daemon/lan.js'
import { startDiscovery } from './daemon/discovery.js'
import { loadOrCreateIdentity } from './daemon/identity.js'
import { ensureDaemon } from './daemon/spawn.js'
import { stopDaemon } from './daemon/daemon-control.js'
import { runStdioProxy } from './daemon/proxy-stdio.js'
import { installService, serviceStatus, uninstallService } from './daemon/service.js'
import { DEFAULT_BRIDGE_PORT, DEFAULT_LAN_PORT, DEFAULT_MCP_PORT, registryFile } from './daemon/paths.js'

const DEVICE_TRANSPORTS: readonly string[] = ['adb', 'lan', 'auto']
const USAGE = 'Usage: assists-mcp [--mode local --device-transport adb|lan|auto] | ' +
  'serve --device-transport adb|lan|auto [--listen host:port] [--lan-listen host:port|off] [--token <t>|--no-token] | ' +
  'daemon start|stop|status|restart | service install|uninstall|status | pair --device-transport adb|lan'

function parseListen(value: string): { host: string; port: number } {
  const trimmed = value.trim()
  const match = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed) ?? /^([^:]+):(\d+)$/.exec(trimmed)
  if (!match) throw new Error(`Invalid --listen value: ${value} (expected host:port)`)
  const port = Number(match[2])
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid --listen port: ${match[2]}`)
  }
  return { host: match[1]!, port }
}

/** 网络变化后同步 daemon.json 里的 hosts；只更新仍属于当前进程的注册表。 */
async function refreshRegistryHosts(pid: number, hosts: string[]): Promise<void> {
  const current = await readRegistry()
  if (!current || current.pid !== pid) return
  await writeRegistry({
    pid: current.pid,
    startedAt: current.startedAt,
    mcpHost: current.mcpHost,
    mcpPort: current.mcpPort,
    bridgePort: current.bridgePort,
    lanPort: current.lanPort,
    token: current.token,
    hosts,
    transport: current.transport,
    version: current.version,
  })
}

/**
 * 常驻本地 HTTP 服务：多个客户端共用一个进程、一条手机连接。
 * 同时启动 stdio 桥接端口与局域网发现端口，端口被占用时自动向后顺延。
 */
async function startServe(argv: string[]): Promise<void> {
  let transport: DaemonTransport | undefined
  let listen = process.env.ASSISTS_MCP_LOCAL_LISTEN?.trim() || `127.0.0.1:${DEFAULT_MCP_PORT}`
  let lanListen = process.env.ASSISTS_MCP_LAN_LISTEN?.trim() || `0.0.0.0:${DEFAULT_LAN_PORT}`
  let tokenOption: string | null | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--device-transport') transport = argv[++i] as DaemonTransport | undefined
    else if (arg === '--listen') listen = argv[++i] ?? ''
    else if (arg === '--lan-listen') lanListen = argv[++i] ?? ''
    else if (arg === '--token') tokenOption = argv[++i] ?? ''
    else if (arg === '--no-token') tokenOption = null
    else throw new Error(`Unknown serve option: ${arg}`)
  }
  if (!transport || !DEVICE_TRANSPORTS.includes(transport)) {
    throw new Error('serve requires --device-transport adb|lan|auto')
  }
  const { host, port } = parseListen(listen)

  const release = await acquireInstanceLock()
  if (!release) {
    const healthy = await readHealthyRegistry()
    if (healthy) {
      console.error(`assists-mcp daemon is already running (pid ${healthy.pid}, port ${healthy.mcpPort}).`)
      return
    }
    throw new Error('Another assists-mcp daemon holds the lock but is not responding. ' +
      'Run "assists-mcp daemon stop" or remove ~/.config/assists-mcp/daemon.lock.')
  }
  process.once('exit', () => { void release() })
  // 清理逻辑可能因为 keep-alive 连接而挂住，给一个硬退出兜底。
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      setTimeout(() => process.exit(signal === 'SIGINT' ? 130 : 143), 3_000).unref()
    })
  }

  setDaemonMode(true)
  setLocalMode(true, transport)
  const token = tokenOption === null
    ? undefined
    : tokenOption?.trim() || process.env.ASSISTS_MCP_LOCAL_TOKEN?.trim() || await loadOrCreateLocalToken()
  if (!token) throw new Error('Daemon requires a bearer token for local clients.')

  const removed = await dedupePairedDevices().catch(() => 0)
  if (removed) logEvent('device_records_deduped', { removed })
  const identity = await loadOrCreateIdentity()

  const http = await startWithPortFallback(port, async (candidate) => {
    const started = await startLocalHttpTransport({ host, port: candidate, token })
    return { server: started, port: started.port }
  })

  const bridgePort = port === 0 ? 0 : (http.port === DEFAULT_BRIDGE_PORT ? DEFAULT_BRIDGE_PORT + 1 : DEFAULT_BRIDGE_PORT)
  const bridge = await startWithPortFallback(bridgePort, async (candidate) => {
    const started = await startStdioBridge({ host: '127.0.0.1', port: candidate, token: token! })
    return { server: started, port: started.port }
  })

  const lanSetting = lanListen.trim().toLowerCase()
  const lanDisabled = lanSetting === 'off' || lanSetting === '0' || lanSetting === 'false'
  const lanTarget = lanDisabled ? null : parseListen(lanListen)
  let lan: { port: number; close: () => Promise<void> } | undefined
  if (lanTarget) {
    try {
      lan = await startWithPortFallback(lanTarget.port, async (candidate) => {
        const started = await startLanListener({
          host: lanTarget.host,
          port: candidate,
          token: token!,
          getInfo: () => ({
            mcpPort: http.port,
            transport: transport!,
            hosts: localIpv4Hosts(),
            computerId: identity.id,
            computerName: identity.name,
          }),
        })
        return { server: started, port: started.port }
      }).then((started) => started.server)
    } catch (error) {
      // 局域网发现失败不影响本机 Agent 使用。
      logEvent('lan_listener_failed', { message: error instanceof Error ? error.message : String(error) })
      console.error(`Warning: LAN discovery listener failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const hosts = localIpv4Hosts()
  await writeRegistry({
    pid: process.pid,
    startedAt: Date.now(),
    mcpHost: host,
    mcpPort: http.port,
    bridgePort: bridge.port,
    lanPort: lan?.port ?? null,
    token,
    hosts,
    transport,
  })

  startLocalHeartbeat()

  const stopDiscovery = lan
    ? startDiscovery({
        lanPort: lan.port,
        mcpPort: http.port,
        transport,
        getHosts: localIpv4Hosts,
        onHostsChanged: (nextHosts) => {
          void refreshRegistryHosts(process.pid, nextHosts).catch((error: unknown) => {
            logEvent('registry_hosts_refresh_failed', {
              message: error instanceof Error ? error.message : String(error),
            })
          })
        },
        computerId: identity.id,
        computerName: identity.name,
      })
    : () => undefined

  logLocalMcp('daemon_start', {
    pid: process.pid,
    version: PACKAGE_VERSION,
    transport,
    mcpPort: http.port,
    bridgePort: bridge.port,
    lanPort: lan?.port ?? null,
    hosts,
    computerId: identity.id.slice(0, 8),
    computerName: identity.name,
  })

  registerLocalCleanup(async () => {
    logLocalMcp('daemon_stop', { pid: process.pid, transport })
    stopDiscovery()
    await lan?.close().catch(() => undefined)
    await bridge.server.close().catch(() => undefined)
    await http.server.close().catch(() => undefined)
    await clearRegistry(process.pid)
    await release()
  })

  console.error(`assists-mcp ${PACKAGE_VERSION} — local daemon (${transport})`)
  console.error(`  url    = ${http.server.url}`)
  console.error(`  bridge = 127.0.0.1:${bridge.port}`)
  if (lan) console.error(`  lan    = 0.0.0.0:${lan.port}${hosts.length ? ` (${hosts.join(', ')})` : ''}`)
  console.error(`  token  = ${token}  (Authorization: Bearer <token>)`)
  console.error(`  state  = ${registryFile()}`)
}

async function startLocalStdio(transport: LocalTransport): Promise<void> {
  setLocalMode(true, transport)
  logLocalMcp('local_stdio_start', { pid: process.pid, version: PACKAGE_VERSION, transport })
  const server = createAssistsMcpServer(createMemoryAuthStore())
  await server.connect(new StdioServerTransport())
  startLocalHeartbeat()
}

async function startDaemonCommand(argv: string[]): Promise<void> {
  const action = argv[0] ?? 'start'
  if (action === 'start') {
    let transport: DaemonTransport = 'auto'
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === '--device-transport') transport = argv[++i] as DaemonTransport
      else throw new Error(`Unknown daemon option: ${argv[i]}`)
    }
    const daemon = await ensureDaemon(transport)
    console.error(`assists-mcp daemon ready (pid ${daemon.pid}, port ${daemon.mcpPort}, lan ${daemon.lanPort ?? '-'})`)
    return
  }
  if (action === 'status') {
    const entry = await readRegistry()
    if (!entry) {
      console.error('assists-mcp daemon: not running (no registry)')
      console.error(await serviceStatus())
      return
    }
    const healthy = await probeDaemon(entry)
    const devices = await listPairedDevices().catch(() => [])
    console.error(`assists-mcp daemon: ${healthy ? 'running' : 'not responding'}`)
    console.error(`  version  = ${entry.version}`)
    console.error(`  pid      = ${entry.pid}`)
    console.error(`  url      = http://${entry.mcpHost}:${entry.mcpPort}/mcp`)
    console.error(`  bridge   = 127.0.0.1:${entry.bridgePort}`)
    console.error(`  lan      = ${entry.lanPort ? `0.0.0.0:${entry.lanPort}` : '(disabled)'}`)
    console.error(`  devices  = ${new Set(devices.map((item) => item.id)).size}`)
    console.error(await serviceStatus())
    return
  }
  if (action === 'stop') {
    const entry = await readRegistry()
    if (!entry) {
      console.error('assists-mcp daemon: not running')
      return
    }
    await stopDaemon(entry, 5_000)
    console.error('assists-mcp daemon: stopped')
    return
  }
  if (action === 'restart') {
    await startDaemonCommand(['stop'])
    await startDaemonCommand(['start', ...argv.slice(1)])
    return
  }
  throw new Error(`Unknown daemon action: ${action}`)
}

async function startServiceCommand(argv: string[]): Promise<void> {
  const action = argv[0]
  if (action === 'install') return installService()
  if (action === 'uninstall') return uninstallService()
  if (action === 'status') {
    console.error(await serviceStatus())
    return
  }
  throw new Error('Usage: assists-mcp service install|uninstall|status')
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (args[0] === 'serve') {
    await startServe(args.slice(1))
    return
  }
  if (args[0] === 'daemon') {
    await startDaemonCommand(args.slice(1))
    return
  }
  if (args[0] === 'service') {
    await startServiceCommand(args.slice(1))
    return
  }
  if (args.length === 3 && args[0] === 'pair' && args[1] === '--device-transport' &&
      (args[2] === 'adb' || args[2] === 'lan')) {
    await pairLocalDevice(args[2])
    return
  }
  if (args.length) {
    if (args.length !== 4 || args[0] !== '--mode' || args[1] !== 'local' ||
        args[2] !== '--device-transport' || !DEVICE_TRANSPORTS.includes(args[3]!)) {
      throw new Error(USAGE)
    }
    const transport = args[3] as LocalTransport
    if (process.env.ASSISTS_MCP_DAEMON === '0') {
      await startLocalStdio(transport)
      return
    }
    try {
      await runStdioProxy(transport as DaemonTransport)
      return
    } catch (error) {
      logEvent('daemon_proxy_failed', { message: error instanceof Error ? error.message : String(error) })
      console.error(`assists-mcp: shared daemon unavailable (${error instanceof Error ? error.message : String(error)}); ` +
        'falling back to in-process mode.')
      await startLocalStdio(transport)
      return
    }
  }
  console.error(
    `assists-mcp — cloud relay via ${getAssistsServerUrl()}`,
  )
  logEvent('mcp_start', { serverUrl: getAssistsServerUrl() })
  await startHttpTransport()
}

main().catch((err) => {
  console.error('assists-mcp failed to start:', err)
  process.exit(1)
})
