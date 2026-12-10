import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { Agent, request } from 'node:https'
import { connect as connectTcp } from 'node:net'
import { homedir } from 'node:os'
import path from 'node:path'
import { getLocalDeviceTransport } from '../config.js'
import { logEvent } from '../utils/file-logger.js'
import { forwardAdbPort, listAdbDevices, selectAdbDevice } from './adb-device.js'
import { discoverLanHost } from './lan-discovery.js'
import { registerLocalCleanup } from './local-lifecycle.js'
import { selectedDevice, saveSelection } from './local-selection.js'

type LocalDevice = {
  transport: 'adb' | 'lan'
  host: string
  port: number
  certificate: string
  certificateSha256: string
  token: string
  serial?: string
}

type Connection = { device: LocalDevice; host: string; port: number }

/** 手机在后台被系统冻结时首次握手实测 20~60 秒，探测和心跳的超时都必须比它更有耐心。 */
const PROBE_TIMEOUT_MS = 90_000
const HEARTBEAT_TIMEOUT_MS = 60_000
/** 地址不可达时最多每 30 秒扫一次局域网，避免心跳每 10 秒扫全网段。 */
const DISCOVERY_COOLDOWN_MS = 30_000
let discoveryAt = 0

/**
 * 专用 keep-alive 连接池。Node 19+ 的 https.globalAgent 内置 5 秒空闲超时，
 * 而心跳间隔是 10 秒：每次都会先被掐断，导致每条请求都要重走一次 20~60 秒的冷握手。
 */
const agent = new Agent({ keepAlive: true, maxSockets: 4, maxFreeSockets: 4 })

/**
 * 本地 HTTP daemon 模式下多个客户端共享同一台手机：RPC 串行执行，
 * 避免两个 agent 的点击 / 切前台互相打断。心跳走 requestRpc，不受此队列影响。
 */
let callQueue: Promise<unknown> = Promise.resolve()

function serialized<T>(run: () => Promise<T>): Promise<T> {
  const result = callQueue.then(run, run)
  callQueue = result.catch(() => undefined)
  return result
}

let devicePromise: Promise<Connection> | undefined
let currentForward: (() => Promise<void>) | undefined
let unregisterForward: (() => void) | undefined
let autoDeviceId: string | undefined
let generation = 0
let actualTransport: 'adb' | 'lan' | undefined

class LocalRpcHttpError extends Error {
  constructor(readonly status: number, readonly body = '') {
    // 带上响应体：手机端 NanoHTTPD 的框架级错误是纯文本，排查时能直接看出是帧错位还是业务拒绝。
    super(`Local device returned HTTP ${status}${body ? `: ${body.replace(/\s+/g, ' ').slice(0, 120)}` : ''}`)
  }
}

export function getActualLocalTransport(): 'adb' | 'lan' | undefined { return actualTransport }

/**
 * 手机端关闭本地 MCP / 服务重启时会关闭已建立的 keep-alive 连接。
 * 心跳本身每 10 秒才跑一次，光等下一次 tick 会让「关闭后再打开」多等几秒，
 * 因此这里把连接被关闭的事件转成一次即时心跳重试。
 */
let socketClosedListener: (() => void) | undefined
const observedSockets = new WeakSet<object>()
export function setLocalSocketClosedListener(listener: (() => void) | undefined): void { socketClosedListener = listener }

function watchSocket(socket: import('node:net').Socket | null | undefined): void {
  if (!socket || !socketClosedListener || observedSockets.has(socket)) return
  observedSockets.add(socket)
  socket.once('close', () => socketClosedListener?.())
}

function cleanupForward(): void {
  const close = currentForward
  currentForward = undefined
  unregisterForward?.()
  unregisterForward = undefined
  if (close) void close().catch(() => undefined)
}

function invalidateConnection(): void {
  devicePromise = undefined
  actualTransport = undefined
  cleanupForward()
}

async function readDevice(file: string): Promise<LocalDevice> {
  let device: LocalDevice
  try { device = JSON.parse(await readFile(file, 'utf8')) as LocalDevice }
  catch { throw new Error('Local device is not paired. Complete pairing before connecting.') }
  if (!['adb', 'lan'].includes(device.transport) ||
      typeof device.host !== 'string' || !device.host.trim() ||
      !Number.isInteger(device.port) || device.port < 1 || device.port > 65535 ||
      typeof device.certificate !== 'string' || !device.certificate.includes('BEGIN CERTIFICATE') ||
      typeof device.certificateSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(device.certificateSha256) ||
      typeof device.token !== 'string' || device.token.length < 32) {
    throw new Error('Local device configuration is invalid.')
  }
  return device
}

export function localPairingChanged(): void {
  generation++
  autoDeviceId = undefined
  invalidateConnection()
}

async function loadDevice(): Promise<{ device: LocalDevice; file: string }> {
  let file = process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()
  if (!file) {
    const directory = path.join(homedir(), '.config', 'assists-mcp', 'devices')
    const names = await readdir(directory).catch(() => [] as string[])
    const selectedId = process.env.ASSISTS_MCP_DEVICE_ID?.trim().toLowerCase() || await selectedDevice(names.filter((name) => name.endsWith(`-${getLocalDeviceTransport()}.json`)).map((name) => path.join(directory, name)))
    const suffix = `-${getLocalDeviceTransport()}.json`
    const matching = names.filter((name) => name.endsWith(suffix) && (!selectedId || name.startsWith(selectedId)))
    if (matching.length > 1) throw new Error(`Multiple paired devices found: ${matching.map((name) => name.slice(0, 12)).join(', ')}. Set ASSISTS_MCP_DEVICE_ID.`)
    if (!matching.length) throw new Error('Local device is not paired. Complete pairing before connecting.')
    file = path.join(directory, matching[0])
  }
  const device = await readDevice(file)
  if (device.transport !== getLocalDeviceTransport()) throw new Error('Local device configuration does not match the selected transport.')
  return { device, file }
}

async function connectCandidate(device: LocalDevice, transport: 'adb' | 'lan', serial?: string): Promise<Connection> {
  if (transport === 'lan') return { device, host: process.env.ASSISTS_MCP_DEVICE_HOST?.trim() || device.host, port: device.port }
  const requested = serial || process.env.ASSISTS_MCP_ADB_SERIAL?.trim()
  let selected
  if (requested || !device.serial) {
    selected = await selectAdbDevice(requested)
  } else {
    const devices = await listAdbDevices()
    const paired = devices.find((item) => item.serial === device.serial && item.state === 'device')
    const ready = devices.filter((item) => item.state === 'device')
    if (paired) selected = paired
    else if (ready.length === 1) selected = ready[0]
    else selected = await selectAdbDevice(device.serial)
  }
  const forward = await forwardAdbPort(selected.serial, device.port)
  currentForward = forward.close
  unregisterForward = registerLocalCleanup(forward.close)
  return { device, host: '127.0.0.1', port: forward.port }
}

async function requestRpc<T>({ device, host, port }: Connection, action: string, payload?: unknown, timeout = 130_000, retried = false): Promise<T> {
  const id = randomUUID()
  const body = JSON.stringify({ version: 1, id, action, payload: payload ?? null })
  return new Promise<T>((resolve, reject) => {
    const req = request({
      hostname: host, port, path: '/rpc', method: 'POST', ca: device.certificate, agent,
      checkServerIdentity: (_hostname, cert) => {
        const fingerprint = createHash('sha256').update(cert.raw).digest('hex')
        return fingerprint.toLowerCase() === device.certificateSha256.toLowerCase()
          ? undefined : new Error('Local device certificate does not match the paired device.')
      },
      headers: { 'content-type': 'application/json', authorization: `Bearer ${device.token}`, 'content-length': Buffer.byteLength(body) },
      timeout,
    }, (response) => {
      const chunks: Buffer[] = []
      let length = 0
      response.on('data', (chunk: Buffer) => {
        length += chunk.length
        if (length > 32 * 1024 * 1024) req.destroy(new Error('Local device response exceeds size limit.'))
        else chunks.push(chunk)
      })
      response.on('error', reject)
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        try {
          if (response.statusCode !== 200) {
            /**
             * 手机端 NanoHTTPD 的框架级错误是纯文本（例如 keep-alive 连接上残留了上一个请求的 body
             * 时返回 "BAD REQUEST: Syntax error ..."）并会立刻断开连接。这类响应说明本次请求
             * 根本没被解析执行，丢掉这条连接后重试一次是安全的。
             */
            if (!retried && !/^\s*\{/.test(text)) {
              req.destroy()
              resolve(requestRpc<T>({ device, host, port }, action, payload, timeout, true))
              return
            }
            throw new LocalRpcHttpError(response.statusCode ?? 0, text.slice(0, 200))
          }
          const result = JSON.parse(text) as { version: number; id: string; ok: boolean; data?: T; error?: string }
          if (result.version !== 1 || result.id !== id) throw new Error('Invalid local device response.')
          if (!result.ok) throw new Error(result.error || 'Local device request failed.')
          watchSocket(response.socket)
          resolve(result.data as T)
        } catch (error) { reject(error) }
      })
    })
    req.on('timeout', () => req.destroy(new Error('Local device request timed out.')))
    req.on('error', reject)
    req.end(body)
  })
}

/** 探测手机是否可达；手机在后台被系统冻结时首次响应可能要 20~60 秒。 */
async function probeConnection(connection: Connection): Promise<void> {
  await requestRpc(connection, 'get_mcp_info', undefined, PROBE_TIMEOUT_MS)
}

/** 秒级 TCP 探测：地址已失效时不必等满一次完整请求超时，直接进入重发现。 */
function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connectTcp({ host, port })
    let settled = false
    const finish = (open: boolean): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(2_000, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

/** 地址失效时按证书指纹重新发现手机，成功则把新地址写回配对文件。 */
async function rediscoverHost(connection: Connection, loaded: { device: LocalDevice; file: string }): Promise<Connection | undefined> {
  if (process.env.ASSISTS_MCP_DEVICE_HOST?.trim()) return undefined
  if (Date.now() - discoveryAt < DISCOVERY_COOLDOWN_MS) return undefined
  discoveryAt = Date.now()
  const host = await discoverLanHost(connection.port, loaded.device.certificateSha256)
  logEvent('local_rediscovery', { port: connection.port, found: host ?? null })
  if (!host || host === connection.host) return undefined
  // 指纹已确认是同一台手机，直接采用；首个 RPC 会完成 token 等最终校验。
  loaded.device.host = host
  try {
    const temp = `${loaded.file}.${randomBytes(8).toString('hex')}.tmp`
    await writeFile(temp, JSON.stringify(loaded.device, null, 2), { mode: 0o600, flag: 'wx' })
    await rename(temp, loaded.file)
  } catch (error) {
    logEvent('local_rediscovery_persist_failed', { host, message: error instanceof Error ? error.message : String(error) })
  }
  return { device: loaded.device, host, port: connection.port }
}

async function connectLan(loaded: { device: LocalDevice; file: string }): Promise<Connection> {
  const connection = await connectCandidate(loaded.device, 'lan')
  if (!(await reachable(connection.host, connection.port))) {
    const rediscovered = await rediscoverHost(connection, loaded)
    if (rediscovered) return rediscovered
    throw new Error(`Local device ${connection.host}:${connection.port} is unreachable. The phone may have changed networks; pair again or set ASSISTS_MCP_DEVICE_HOST.`)
  }
  try {
    await probeConnection(connection)
    return connection
  } catch (error) {
    if (error instanceof LocalRpcHttpError) throw error
    const rediscovered = await rediscoverHost(connection, loaded)
    if (rediscovered) return rediscovered
    throw error
  }
}

async function connectDevice(version: number): Promise<Connection> {
  const mode = getLocalDeviceTransport()
  if (mode !== 'auto') {
    const loaded = await loadDevice()
    const connection = loaded.device.transport === 'lan'
      ? await connectLan(loaded)
      : await connectCandidate(loaded.device, loaded.device.transport)
    if (version !== generation) throw new Error('Device selection changed. Retry the request.')
    actualTransport = loaded.device.transport
    return connection
  }
  const explicit = process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()
  const dir = path.join(homedir(), '.config', 'assists-mcp', 'devices')
  const files = explicit ? [explicit] : (await readdir(dir).catch(() => [] as string[]))
    .filter((name) => /-(adb|lan)\.json$/.test(name)).map((name) => path.join(dir, name))
  const id = process.env.ASSISTS_MCP_DEVICE_ID?.trim().toLowerCase() || autoDeviceId || (explicit ? undefined : await selectedDevice(files))
  const devices = (await Promise.all(files.map(async (file) => ({ device: await readDevice(file), file }))))
    .filter(({ device }) => !id || device.certificateSha256.toLowerCase().startsWith(id))
  if (!devices.length) throw new Error('No paired local device found. Run pair_device to pair a device.')
  const requestedSerial = process.env.ASSISTS_MCP_ADB_SERIAL?.trim()
  const adbDevices = await listAdbDevices().catch(() => [])
  const ready = adbDevices.filter((item) => item.state === 'device' && (!requestedSerial || item.serial === requestedSerial))
  const adbCandidates = devices.filter(({ device }) => device.transport === 'adb' && device.serial && ready.some((item) => item.serial === device.serial))
    .map(({ device }) => ({ device, serial: device.serial! }))
  if (!adbCandidates.length && ready.length === 1) {
    for (const { device } of devices) adbCandidates.push({ device, serial: ready[0].serial })
  }
  const identities = new Set(adbCandidates.map((item) => item.device.certificateSha256.toLowerCase()))
  const lanCandidates = devices.filter(({ device }) => device.transport === 'lan')
  // adb 侧的歧义只影响「能不能用 adb 连这一台」，不该让整体连接失败：选中的设备有局域网记录时
  // 直接走局域网即可（真机现象：两台手机同时插 USB，用 Wi-Fi 扫码配对新手机后一直显示未连接，
  // 必须拔掉另一台 USB 才恢复）。只有局域网也没有候选时，才需要人来消除歧义。
  if (identities.size > 1 || (ready.length > 1 && !adbCandidates.length && !lanCandidates.length)) {
    throw new Error('Multiple devices found. Set ASSISTS_MCP_DEVICE_ID and ASSISTS_MCP_ADB_SERIAL to choose one.')
  }
  let chosenId = autoDeviceId || [...identities][0]
  for (const candidate of adbCandidates) {
    chosenId = candidate.device.certificateSha256.toLowerCase()
    try {
      const connection = await connectCandidate(candidate.device, 'adb', candidate.serial)
      await requestRpc(connection, 'get_mcp_info', undefined, PROBE_TIMEOUT_MS)
      if (version !== generation) throw new Error('Device selection changed. Retry the request.')
      autoDeviceId = chosenId
      actualTransport = 'adb'
      return connection
    } catch { cleanupForward() }
  }
  const lan = lanCandidates.filter(({ device }) => !chosenId || device.certificateSha256.toLowerCase() === chosenId)
  if (lan.length > 1) throw new Error('Multiple paired LAN devices found. Set ASSISTS_MCP_DEVICE_ID to choose one.')
  if (!lan.length) throw new Error('No reachable ADB device or matching paired LAN device. Pair this device over LAN to enable fallback.')
  const connection = await connectLan(lan[0])
  if (version !== generation) throw new Error('Device selection changed. Retry the request.')
  autoDeviceId = lan[0].device.certificateSha256.toLowerCase()
  actualTransport = 'lan'
  return connection
}

async function getConnection(): Promise<Connection> {
  if (!devicePromise) {
    const version = generation
    const pending = connectDevice(version).then(async (connection) => {
      if (version !== generation) throw new Error('Device selection changed. Retry the request.')
      if (!process.env.ASSISTS_MCP_DEVICE_ID?.trim() && !process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()) await saveSelection(connection.device.certificateSha256.toLowerCase())
      return connection
    }).catch((error) => { if (devicePromise === pending) devicePromise = undefined; throw error })
    devicePromise = pending
  }
  return devicePromise
}

export async function localRpc<T>(action: string, payload?: unknown): Promise<T> {
  return serialized(async () => {
    const version = generation
    const connection = getConnection()
    try { return await requestRpc<T>(await connection, action, payload) }
    catch (error) { if (version === generation) invalidateConnection(); throw error }
  })
}

/** 撤销配对后如果由另一个进程重新配对，正在运行的连接仍然握着旧 token：读回配对文件里的最新值。 */
async function diskToken(device: LocalDevice): Promise<string | undefined> {
  const explicit = process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()
  const directory = path.join(homedir(), '.config', 'assists-mcp', 'devices')
  const files = explicit ? [explicit] : (await readdir(directory).catch(() => [] as string[]))
    .filter((name) => /-(adb|lan)\.json$/.test(name)).map((name) => path.join(directory, name))
  for (const file of files) {
    const current = await readDevice(file).catch(() => undefined)
    if (current && current.transport === device.transport &&
        current.certificateSha256.toLowerCase() === device.certificateSha256.toLowerCase()) return current.token
  }
  return undefined
}

/** 心跳不支持的旧手机端返回 HTTP 400，不应使现有连接失效。 */
export async function localHeartbeat(sessionId: string, offline = false): Promise<void> {
  if (offline && !devicePromise) return
  const version = generation
  const connection = getConnection()
  let target: Connection | undefined
  try {
    target = await connection
    const transport = actualTransport
    if (!transport) return
    await requestRpc(target, 'connection_heartbeat', { sessionId, transport, offline }, HEARTBEAT_TIMEOUT_MS)
  } catch (error) {
    if (error instanceof LocalRpcHttpError && error.status === 401 && target && version === generation) {
      const token = await diskToken(target.device).catch(() => undefined)
      const transport = actualTransport
      if (token && token !== target.device.token && transport) {
        target.device.token = token
        return requestRpc(target, 'connection_heartbeat', { sessionId, transport, offline }, HEARTBEAT_TIMEOUT_MS)
      }
    }
    if (!(error instanceof LocalRpcHttpError) && version === generation) invalidateConnection()
    throw error
  }
}
