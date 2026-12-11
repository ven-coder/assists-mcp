/**
 * 常驻 daemon 端到端测试：
 * - 单实例（多 Agent 共享同一 daemon）
 * - 注册表 / 健康检查
 * - 局域网 /discover、/enroll 幂等与校验
 * - MCP 工具 discover_devices / list_devices / forget_device
 * - 端口被占用时自动顺延
 *
 * 运行：npm run test:daemon
 */

import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url))
const token = 'daemon-test-token-'.padEnd(44, 'z')
const children: ChildProcess[] = []
const cleanups: Array<() => Promise<void>> = []

type Registry = {
  pid: number
  mcpPort: number
  bridgePort: number
  lanPort: number | null
  token: string
  version: string
}

async function readRegistry(home: string): Promise<Registry | null> {
  try {
    return JSON.parse(await readFile(path.join(home, '.config', 'assists-mcp', 'daemon.json'), 'utf8')) as Registry
  } catch {
    return null
  }
}

async function waitFor<T>(what: string, run: () => Promise<T | null>, timeoutMs = 25_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await run()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

async function waitHealthy(home: string, expectedPid?: number): Promise<Registry> {
  return waitFor('daemon health', async () => {
    const registry = await readRegistry(home)
    if (!registry) return null
    if (expectedPid && registry.pid !== expectedPid) return null
    try {
      const response = await fetch(`http://127.0.0.1:${registry.mcpPort}/health`, {
        headers: { authorization: `Bearer ${registry.token}` },
        signal: AbortSignal.timeout(800),
      })
      const body = await response.json() as { ok?: boolean; pid?: number }
      return body.ok && body.pid === registry.pid ? registry : null
    } catch {
      return null
    }
  })
}

async function startDaemon(home: string, args: string[]): Promise<{ child: ChildProcess; registry: Registry }> {
  const child = spawn(process.execPath, [entry, 'serve', '--device-transport', 'auto', ...args], {
    env: { ...process.env, HOME: home, ASSISTS_MCP_MDNS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.push(child)
  let stderr = ''
  child.stderr?.on('data', (chunk) => { stderr += chunk.toString() })
  const registry = await waitHealthy(home).catch((error) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${stderr}`)
  })
  return { child, registry }
}

async function makeCertificate(dir: string): Promise<string> {
  const { execFile } = await import('node:child_process')
  await new Promise<void>((resolve, reject) => {
    execFile('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-nodes', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem'),
      '-subj', '/CN=Assists Local MCP', '-days', '1'], { timeout: 15_000 }, (error) => error ? reject(error) : resolve())
  })
  return readFile(path.join(dir, 'cert.pem'), 'utf8')
}

async function enroll(lanPort: number, payload: Record<string, unknown>): Promise<Response> {
  return fetch(`http://127.0.0.1:${lanPort}/enroll`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

async function withClient<T>(transport: InstanceType<typeof StdioClientTransport> | StreamableHTTPClientTransport, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'daemon-test', version: '0.0.0' }, { capabilities: {} })
  await client.connect(transport)
  try { return await run(client) } finally { await client.close().catch(() => undefined) }
}

const workDir = await mkdtemp(path.join(tmpdir(), 'assists-daemon-'))
const home = path.join(workDir, 'home')
const home2 = path.join(workDir, 'home2')
const certificate = await makeCertificate(workDir)

try {
  const { registry } = await startDaemon(home, ['--listen', '127.0.0.1:0', '--lan-listen', '127.0.0.1:0', '--token', token])
  assert.ok(registry.mcpPort > 0 && registry.lanPort, 'daemon should expose MCP and LAN ports')

  // /discover
  const discover = await (await fetch(`http://127.0.0.1:${registry.lanPort}/discover`)).json() as
    { v: number; app: string; mcpPort: number }
  assert.equal(discover.v, 1)
  assert.equal(discover.app, 'assists-mcp')
  assert.equal(discover.mcpPort, registry.mcpPort)

  // /enroll 幂等：同 deviceKey 重复连接只更新，不新增文件
  const deviceKey = 'test-android-id-0001'
  const base = {
    v: 1, deviceKey, model: 'PJZ110', name: 'OnePlus 13',
    certificate, port: 39173, token: 'phone-token-'.padEnd(48, 'p'),
  }
  const first = await enroll(registry.lanPort!, base)
  assert.equal(first.status, 200, await first.clone().text())
  const firstBody = await first.json() as { ok: boolean; deviceId: string }
  assert.equal(firstBody.ok, true)
  const selection = JSON.parse(await readFile(path.join(home, '.config', 'assists-mcp', 'devices', 'selection.json'), 'utf8')) as { deviceId?: string }
  assert.equal(selection.deviceId, firstBody.deviceId, 'enroll must switch the default device to the phone that just connected')
  const second = await enroll(registry.lanPort!, { ...base, model: 'PJZ110 (updated)' })
  assert.equal(second.status, 200)
  assert.equal((await second.json() as { deviceId: string }).deviceId, firstBody.deviceId)

  const deviceFiles = (await readdir(path.join(home, '.config', 'assists-mcp', 'devices')))
    .filter((name) => name.endsWith('.json') && name !== 'selection.json')
  assert.equal(deviceFiles.length, 1, `expected one device record, got ${deviceFiles.join(', ')}`)

  // 非法 token 必须拒绝
  const invalid = await enroll(registry.lanPort!, { ...base, token: 'short' })
  assert.equal(invalid.status, 400)

  // HTTP MCP：工具可见、设备可列出
  await withClient(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${registry.mcpPort}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  }) as never, async (client) => {
    const tools = (await client.listTools()).tools.map((tool) => tool.name)
    assert.ok(tools.includes('discover_devices'), 'discover_devices tool missing')
    assert.ok(tools.includes('forget_device'), 'forget_device tool missing')
    const listed = await client.callTool({ name: 'list_devices', arguments: {} }) as { content: Array<{ text: string }> }
    const payload = JSON.parse(listed.content[0]!.text) as { devices: Array<{ model: string | null }> }
    assert.equal(payload.devices.length, 1)
    assert.equal(payload.devices[0]!.model, 'PJZ110 (updated)')
  })

  // 两个 stdio 代理共享同一个 daemon
  const proxyHome = { ...process.env, HOME: home, ASSISTS_MCP_MDNS: '0' }
  for (let index = 0; index < 2; index++) {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry, '--mode', 'local', '--device-transport', 'auto'],
      env: proxyHome as Record<string, string>,
      stderr: 'pipe',
    })
    await withClient(transport, async (client) => {
      const listed = await client.callTool({ name: 'list_devices', arguments: {} }) as { content: Array<{ text: string }> }
      const payload = JSON.parse(listed.content[0]!.text) as { devices: Array<{ id: string }> }
      assert.equal(payload.devices.length, 1)
    })
  }
  const afterProxies = await readRegistry(home)
  assert.equal(afterProxies?.pid, registry.pid, 'proxies must reuse the same daemon')

  // forget_device
  await withClient(new StdioClientTransport({
    command: process.execPath,
    args: [entry, '--mode', 'local', '--device-transport', 'auto'],
    env: proxyHome as Record<string, string>,
    stderr: 'pipe',
  }), async (client) => {
    const result = await client.callTool({ name: 'forget_device', arguments: { device: deviceKey } }) as
      { content: Array<{ text: string }> }
    assert.match(result.content[0]!.text, /"ok":true/)
    const listed = await client.callTool({ name: 'list_devices', arguments: {} }) as { content: Array<{ text: string }> }
    assert.equal((JSON.parse(listed.content[0]!.text) as { devices: unknown[] }).devices.length, 0)
  })

  // 端口被占用时自动顺延
  const blocker = createServer()
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve))
  const blockedPort = (blocker.address() as { port: number }).port
  const fallback = await startDaemon(home2, ['--listen', `127.0.0.1:${blockedPort}`, '--lan-listen', 'off', '--token', token])
  assert.notEqual(fallback.registry.mcpPort, blockedPort, 'daemon should pick the next free port')
  await new Promise<void>((resolve) => blocker.close(() => resolve()))
  fallback.child.kill('SIGTERM')
  await new Promise((resolve) => fallback.child.once('exit', resolve))

  // 停止后注册表清理
  children[0]!.kill('SIGTERM')
  await new Promise((resolve) => children[0]!.once('exit', resolve))
  await waitFor('registry cleanup', async () => (await readRegistry(home)) ? null : true, 10_000)
  console.log('daemon test passed')
} finally {
  for (const child of children) {
    if (child.exitCode === null) child.kill('SIGKILL')
  }
  for (const cleanup of cleanups.reverse()) await cleanup().catch(() => undefined)
  await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
}
