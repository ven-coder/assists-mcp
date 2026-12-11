/**
 * 多设备（本地模式）回归：
 * 1) 一个 MCP 进程同时保持两台手机连接，按 device 参数路由
 * 2) device 支持 ADB serial 与设备 ID 前缀
 * 3) 不同设备并行、同一设备串行
 * 4) 多设备且无默认选择时明确报错，selection.json 生效
 */

import assert from 'node:assert/strict'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:https'
import { tmpdir } from 'node:os'
import path from 'node:path'
import selfsigned from 'selfsigned'
import { setLocalMode } from '../src/config.js'
import { localHeartbeat, localPairingChanged, localRpc } from '../src/client/local-rpc.js'
import { listPairedDevices, resolveDeviceId, summarizePairedDevices } from '../src/client/local-devices.js'

if (process.platform === 'win32') {
  console.log('Multi-device test skipped on Windows')
  process.exit(0)
}

const home = await mkdtemp(path.join(tmpdir(), 'assists-multi-device-'))
const devicesDir = path.join(home, '.config', 'assists-mcp', 'devices')
await mkdir(devicesDir, { recursive: true })
process.env.HOME = home
delete process.env.ASSISTS_MCP_DEVICE_CONFIG
delete process.env.ASSISTS_MCP_DEVICE_ID
delete process.env.ASSISTS_MCP_ADB_SERIAL

type Fixture = {
  fingerprint: string
  certificate: string
  port: number
  calls: string[]
  active: number
  maxActive: number
  server: Server
}

async function startFixture(delayMs: number): Promise<Fixture> {
  const pair = selfsigned.generate([{ name: 'commonName', value: 'Multi device test' }], { keySize: 2048, algorithm: 'sha256' })
  const fingerprint = createHash('sha256').update(new X509Certificate(pair.cert).raw).digest('hex')
  const fixture = { fingerprint, certificate: pair.cert, port: 0, calls: [] as string[], active: 0, maxActive: 0 } as Fixture
  const server = createServer({ key: pair.private, cert: pair.cert }, (req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      const rpc = JSON.parse(body) as { id: string; action: string }
      fixture.calls.push(rpc.action)
      fixture.active++
      fixture.maxActive = Math.max(fixture.maxActive, fixture.active)
      setTimeout(() => {
        fixture.active--
        res.end(JSON.stringify({ version: 1, id: rpc.id, ok: true, data: { action: rpc.action, device: fixture.fingerprint.slice(0, 6) } }))
      }, delayMs)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  fixture.port = address.port
  fixture.server = server
  return fixture
}

async function writeLan(fixture: Fixture, serial: string): Promise<void> {
  await writeFile(path.join(devicesDir, `${fixture.fingerprint}-lan.json`), JSON.stringify({
    transport: 'lan',
    host: '127.0.0.1',
    port: fixture.port,
    certificate: fixture.certificate,
    certificateSha256: fixture.fingerprint,
    token: 'test-token-'.padEnd(48, 'x'),
    serial,
  }))
}

const phoneA = await startFixture(0)
const phoneB = await startFixture(0)
const phoneSlow = await startFixture(400)
try {
  await writeLan(phoneA, 'serial-a')
  await writeLan(phoneB, 'serial-b')
  await writeLan(phoneSlow, 'serial-slow')
  setLocalMode(true, 'auto')

  const entries = await listPairedDevices()
  assert.equal(entries.length, 3)
  assert.deepEqual(summarizePairedDevices(entries).map((item) => item.serial).sort(), ['serial-a', 'serial-b', 'serial-slow'])

  // 未指定 device 且有多台：必须报错而不是静默选择
  await assert.rejects(localRpc('get_mcp_info'), /Multiple paired devices/)

  // ADB serial 路由
  const infoA = await localRpc<{ device: string }>('get_mcp_info', undefined, 'serial-a')
  assert.equal(infoA.device, phoneA.fingerprint.slice(0, 6))
  assert.equal(phoneB.calls.length, 0, 'phone B must not be touched')
  assert.equal(phoneA.calls.at(-1), 'get_mcp_info')

  // 设备 ID 前缀路由
  const infoB = await localRpc<{ device: string }>('get_mcp_info', undefined, phoneB.fingerprint.slice(0, 12))
  assert.equal(infoB.device, phoneB.fingerprint.slice(0, 6))

  // 未知设备
  await assert.rejects(localRpc('get_mcp_info', undefined, 'no-such-serial'), /Unknown device/)

  // 不同设备并行：两台各 400ms，串行需要 800ms 以上
  await localRpc('get_mcp_info', undefined, 'serial-slow')
  const started = Date.now()
  await Promise.all([
    localRpc('get_mcp_info', undefined, 'serial-slow'),
    localRpc('get_mcp_info', undefined, 'serial-a'),
  ])
  const elapsed = Date.now() - started
  assert.ok(elapsed < 700, `different devices must run in parallel, took ${elapsed}ms`)

  // 同一设备串行：并发两次请求不能同时在手机上执行
  phoneSlow.maxActive = 0
  await Promise.all([
    localRpc('get_mcp_info', undefined, 'serial-slow'),
    localRpc('get_mcp_info', undefined, 'serial-slow'),
  ])
  assert.equal(phoneSlow.maxActive, 1, 'same-device calls must stay serialized')

  // selection.json 指定默认设备
  const saved = await resolveDeviceId(phoneA.fingerprint)
  await writeFile(path.join(devicesDir, 'selection.json'), JSON.stringify({ deviceId: saved }))
  const infoDefault = await localRpc<{ device: string }>('get_mcp_info')
  assert.equal(infoDefault.device, phoneA.fingerprint.slice(0, 6))

  // 显式 device 不应改写默认选择
  await localRpc('get_mcp_info', undefined, 'serial-b')
  const again = await localRpc<{ device: string }>('get_mcp_info')
  assert.equal(again.device, phoneA.fingerprint.slice(0, 6))

  // 新手机接入（切换默认设备）不能断开已连接的另一台手机：
  // 心跳应同时覆盖缓存连接与新默认设备。
  const aHeartbeats = phoneA.calls.filter((action) => action === 'connection_heartbeat').length
  const bHeartbeats = phoneB.calls.filter((action) => action === 'connection_heartbeat').length
  await writeFile(path.join(devicesDir, 'selection.json'), JSON.stringify({ deviceId: phoneB.fingerprint }))
  localPairingChanged()
  await localHeartbeat('multi-device-session')
  assert.ok(
    phoneA.calls.filter((action) => action === 'connection_heartbeat').length > aHeartbeats,
    'already connected phone A must keep receiving heartbeats after the default device changed',
  )
  assert.ok(
    phoneB.calls.filter((action) => action === 'connection_heartbeat').length > bHeartbeats,
    'new default phone B must start receiving heartbeats without dropping A',
  )
  const stillA = await localRpc<{ device: string }>('get_mcp_info', undefined, 'serial-a')
  assert.equal(stillA.device, phoneA.fingerprint.slice(0, 6))
  const defaultNowB = await localRpc<{ device: string }>('get_mcp_info')
  assert.equal(defaultNowB.device, phoneB.fingerprint.slice(0, 6))

  console.log('Multi-device local routing: PASSED')
} finally {
  delete process.env.HOME
  for (const fixture of [phoneA, phoneB, phoneSlow]) {
    await new Promise<void>((resolve) => fixture.server.close(() => resolve()))
  }
  await rm(home, { recursive: true, force: true })
}
