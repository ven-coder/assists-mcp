/**
 * 发现地址动态刷新与 daemon 版本自愈回归：
 * 1) 版本来自 package.json，版本比较/升级决策正确；
 * 2) 广播载荷每次使用传入的当前 hosts；
 * 3) daemon /discover 与 UDP 广播使用当前本机 IPv4；
 * 4) 旧版本 daemon 会被新客户端自动升级，新版本 daemon 不会被旧客户端降级。
 *
 * 运行：npm run test:discovery-hosts
 */

import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PACKAGE_VERSION } from '../src/config.js'
import { buildBroadcastPayload } from '../src/daemon/discovery.js'
import { localIpv4Hosts } from '../src/daemon/local-hosts.js'
import { compareVersions, shouldUpgradeDaemon } from '../src/daemon/version.js'

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url))
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
const TOKEN = 'test-discovery-token'.padEnd(44, 'z')
const children: ChildProcess[] = []

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

type Registry = { pid: number; mcpPort: number; lanPort: number | null; version: string; hosts: string[] }

async function readRegistry(home: string): Promise<Registry | null> {
  try {
    return JSON.parse(await readFile(path.join(home, '.config', 'assists-mcp', 'daemon.json'), 'utf8')) as Registry
  } catch {
    return null
  }
}

async function waitFor<T>(what: string, run: () => Promise<T | null>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await run()
    if (value) return value
    await sleep(200)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

async function waitHealthy(home: string): Promise<Registry> {
  return waitFor('daemon health', async () => {
    const registry = await readRegistry(home)
    if (!registry) return null
    try {
      const response = await fetch(`http://127.0.0.1:${registry.mcpPort}/health`, {
        headers: { authorization: `Bearer ${TOKEN}` },
        signal: AbortSignal.timeout(800),
      })
      if (!response.ok) return null
      const body = await response.json() as { ok?: boolean; pid?: number }
      return body.ok && body.pid === registry.pid ? registry : null
    } catch {
      return null
    }
  })
}

async function startServe(home: string): Promise<Registry> {
  const child = spawn(process.execPath, [entry, 'serve', '--device-transport', 'auto'], {
    env: {
      ...process.env,
      HOME: home,
      ASSISTS_MCP_MDNS: '0',
      ASSISTS_MCP_LOCAL_LISTEN: '127.0.0.1:0',
      ASSISTS_MCP_LAN_LISTEN: '127.0.0.1:0',
      ASSISTS_MCP_LOCAL_TOKEN: TOKEN,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.push(child)
  let stderr = ''
  child.stderr?.on('data', (chunk) => { stderr += chunk.toString() })
  return waitHealthy(home).catch((error) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${stderr}`)
  })
}

async function startStdioProxy(home: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, [entry, '--mode', 'local', '--device-transport', 'auto'], {
    env: {
      ...process.env,
      HOME: home,
      ASSISTS_MCP_MDNS: '0',
      ASSISTS_MCP_LOCAL_LISTEN: '127.0.0.1:0',
      ASSISTS_MCP_LAN_LISTEN: '127.0.0.1:0',
      ASSISTS_MCP_LOCAL_TOKEN: TOKEN,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  children.push(child)
  return child
}

async function stopChild(child: ChildProcess): Promise<void> {
  child.stdin?.end()
  try { child.kill('SIGTERM') } catch { /* 已退出 */ }
}

async function captureBroadcast(targetPort: number, timeoutMs = 6_000): Promise<Record<string, unknown> | null> {
  const socket = createSocket({ type: 'udp4', reuseAddr: true })
  return new Promise((resolve) => {
    const timer = setTimeout(() => { cleanup(); resolve(null) }, timeoutMs)
    const cleanup = (): void => { clearTimeout(timer); try { socket.close() } catch { /* 已关闭 */ } }
    socket.on('message', (message) => {
      try {
        const parsed = JSON.parse(message.toString('utf8')) as Record<string, unknown>
        if (parsed.port === targetPort) { cleanup(); resolve(parsed) }
      } catch { /* 忽略无关包 */ }
    })
    socket.bind(39174)
  })
}

// 1. 版本与决策
assert.equal(PACKAGE_VERSION, packageJson.version, 'PACKAGE_VERSION must come from package.json')
assert.ok(compareVersions('0.8.8', '0.8.9') < 0)
assert.ok(compareVersions('0.9.0', '0.8.9') > 0)
assert.ok(compareVersions('0.8.9-beta.1', '0.8.9') < 0)
assert.equal(compareVersions('0.8.9', '0.8.9'), 0)
assert.equal(shouldUpgradeDaemon('0.8.8', '0.8.9'), true)
assert.equal(shouldUpgradeDaemon('0.8.9', '0.8.9'), false)
assert.equal(shouldUpgradeDaemon('0.9.0', '0.8.8'), false)

// 2. 广播载荷按调用时传入的 hosts 构造
const payloadOptions = {
  mcpPort: 7800, transport: 'auto', computerId: 'cid', computerName: 'Test-Mac',
}
const firstHosts = buildBroadcastPayload(payloadOptions, 7802, ['192.168.3.156', '192.168.2.1'])
const nextHosts = buildBroadcastPayload(payloadOptions, 7802, ['192.168.0.203', '192.168.0.2'])
assert.deepEqual(firstHosts.hosts, ['192.168.3.156', '192.168.2.1'])
assert.deepEqual(nextHosts.hosts, ['192.168.0.203', '192.168.0.2'])

const workDir = await mkdtemp(path.join(tmpdir(), 'assists-discovery-hosts-'))
const home = path.join(workDir, 'home')
try {
  // 3. /discover 与 UDP 广播都使用当前本机 IPv4
  const daemon = await startServe(home)
  assert.equal(daemon.version, PACKAGE_VERSION)
  const discover = await (await fetch(`http://127.0.0.1:${daemon.lanPort}/discover`)).json() as { hosts: string[] }
  assert.deepEqual(discover.hosts, localIpv4Hosts())
  assert.deepEqual(daemon.hosts, localIpv4Hosts())

  const broadcast = await captureBroadcast(daemon.lanPort!)
  assert.ok(broadcast, 'expected a UDP broadcast packet from the daemon')
  assert.deepEqual(broadcast.hosts, localIpv4Hosts())

  // 4. 旧版本 daemon 会被客户端自动升级
  const registryPath = path.join(home, '.config', 'assists-mcp', 'daemon.json')
  const staleRegistry = JSON.parse(await readFile(registryPath, 'utf8')) as Registry
  await writeFile(registryPath, JSON.stringify({ ...staleRegistry, version: '0.0.1' }, null, 2))
  const proxy = await startStdioProxy(home)
  const upgraded = await waitFor('daemon upgrade', async () => {
    const registry = await readRegistry(home)
    return registry && registry.pid !== daemon.pid && registry.version === PACKAGE_VERSION ? registry : null
  }, 20_000)
  assert.notEqual(upgraded.pid, daemon.pid, 'old daemon should be replaced')
  await stopChild(proxy)
  const afterUpgrade = await waitHealthy(home)
  assert.equal(afterUpgrade.pid, upgraded.pid)

  // 新版本 daemon 不会被较旧客户端降级：把 registry 版本写成比客户端更高，启动客户端应直接复用
  await writeFile(registryPath, JSON.stringify({ ...afterUpgrade, version: '99.0.0' }, null, 2))
  const proxy2 = await startStdioProxy(home)
  await sleep(1_000)
  const reused = await waitHealthy(home)
  assert.equal(reused.pid, afterUpgrade.pid, 'newer daemon must be reused without downgrade')
  assert.equal(reused.version, '99.0.0')
  await stopChild(proxy2)
} finally {
  for (const child of children) {
    try { child.kill('SIGTERM') } catch { /* 已退出 */ }
  }
  const registry = await readRegistry(home)
  if (registry) {
    try { process.kill(registry.pid, 'SIGTERM') } catch { /* 已退出 */ }
  }
  await sleep(300)
  await rm(workDir, { recursive: true, force: true })
}

console.log('Discovery hosts & daemon version self-heal: PASSED')
