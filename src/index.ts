#!/usr/bin/env node
/**
 * assists-mcp — AssistsX 云端中继 MCP Server（仅 Streamable HTTP）
 */

import './load-env.js'
import { getAssistsServerUrl, setLocalMode, type LocalTransport } from './config.js'
import { startHttpTransport } from './transport/http-transport.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createAssistsMcpServer } from './create-mcp-server.js'
import { createMemoryAuthStore } from './auth/auth-store.js'
import { pairLocalDevice } from './client/local-pair.js'
import { registerLocalCleanup, setDaemonMode } from './client/local-lifecycle.js'
import { loadOrCreateLocalToken, startLocalHttpTransport } from './transport/local-http-transport.js'
import { logEvent } from './utils/file-logger.js'
import { startLocalHeartbeat } from './client/local-heartbeat.js'

const DEVICE_TRANSPORTS: readonly string[] = ['adb', 'lan', 'auto']
const USAGE = 'Usage: assists-mcp [--mode local --device-transport adb|lan|auto] | ' +
  'serve --device-transport adb|lan|auto [--listen host:port] [--token <t>|--no-token]'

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

/** 常驻本地 HTTP 服务：多个客户端共用一个进程、一条手机连接。 */
async function startServe(argv: string[]): Promise<void> {
  let transport: LocalTransport | undefined
  let listen = process.env.ASSISTS_MCP_LOCAL_LISTEN?.trim() || '127.0.0.1:7800'
  let tokenOption: string | null | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--device-transport') transport = argv[++i] as LocalTransport | undefined
    else if (arg === '--listen') listen = argv[++i] ?? ''
    else if (arg === '--token') tokenOption = argv[++i] ?? ''
    else if (arg === '--no-token') tokenOption = null
    else throw new Error(`Unknown serve option: ${arg}`)
  }
  if (!transport || !DEVICE_TRANSPORTS.includes(transport)) {
    throw new Error('serve requires --device-transport adb|lan|auto')
  }
  const { host, port } = parseListen(listen)
  const token = tokenOption === null
    ? undefined
    : tokenOption?.trim() || process.env.ASSISTS_MCP_LOCAL_TOKEN?.trim() || await loadOrCreateLocalToken()

  setDaemonMode(true)
  setLocalMode(true, transport)
  startLocalHeartbeat()
  const { url, close } = await startLocalHttpTransport({ host, port, token })
  registerLocalCleanup(close)
  console.error(`assists-mcp — local HTTP daemon (${transport})`)
  console.error(`  url   = ${url}`)
  if (token) console.error(`  token = ${token}  (Authorization: Bearer <token>)`)
  else console.error('  token = (none, loopback only)')
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (args[0] === 'serve') {
    await startServe(args.slice(1))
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
    setLocalMode(true, args[3] as LocalTransport)
    console.error(`assists-mcp — local stdio (${args[3]})`)
    const server = createAssistsMcpServer(createMemoryAuthStore())
    await server.connect(new StdioServerTransport())
    startLocalHeartbeat()
    return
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
