import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { rename, writeFile } from 'node:fs/promises'
import { Agent, request } from 'node:https'
import { connect as connectTcp } from 'node:net'
import { getLocalDeviceTransport } from '../config.js'
import { logEvent } from '../utils/file-logger.js'
import { logLocalMcp, shortLogId } from '../utils/local-mcp-logger.js'
import { forwardAdbPort, listAdbDevices, selectAdbDevice } from './adb-device.js'
import { discoverLanHost } from './lan-discovery.js'
import { registerLocalCleanup } from './local-lifecycle.js'
import { saveSelection } from './local-selection.js'
import {
  listPairedDevices,
  resolveDeviceId,
  shortDeviceId,
  type LocalDevice,
  type PairedDevice,
} from './local-devices.js'

type Connection = {
  device: LocalDevice
  host: string
  port: number
  transport: 'adb' | 'lan'
}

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
 * 每台手机各自一条连接、一个串行队列：同一台设备上的点击 / 切前台仍然顺序执行，
 * 不同手机之间互不阻塞，可以并行操作。
 */
const connections = new Map<string, Promise<Connection>>()
const transportById = new Map<string, 'adb' | 'lan'>()
const forwards = new Map<string, { close: () => Promise<void>; unregister: () => void }>()
const queues = new Map<string, Promise<unknown>>()

function serialized<T>(id: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(id) ?? Promise.resolve()
  const result = previous.then(run, run)
  queues.set(id, result.catch(() => undefined))
  return result
}

let defaultDeviceId: string | undefined
let generation = 0

/** 心跳只在状态变化时写本地 MCP 日志，避免每 10 秒刷屏。 */
const heartbeatStatus = new Map<string, { ok: boolean; transport?: 'adb' | 'lan'; error?: string }>()

/** 断线重试时心跳会每秒重连一次：同一设备同一错误的连接明细最多每分钟记一次，避免 1MB 日志瞬间写满。 */
const CONNECT_LOG_COOLDOWN_MS = 60_000
const connectFailureState = new Map<string, { error: string; loggedAt: number }>()

class LocalRpcHttpError extends Error {
  constructor(readonly status: number, readonly body = '') {
    // 带上响应体：手机端 NanoHTTPD 的框架级错误是纯文本，排查时能直接看出是帧错位还是业务拒绝。
    super(`Local device returned HTTP ${status}${body ? `: ${body.replace(/\s+/g, ' ').slice(0, 120)}` : ''}`)
  }
}

export function getActualLocalTransport(): 'adb' | 'lan' | undefined {
  return defaultDeviceId ? transportById.get(defaultDeviceId) : undefined
}

/** 指定设备本次实际使用的 transport；未连接时为 undefined。 */
export function getLocalTransportFor(id: string): 'adb' | 'lan' | undefined {
  return transportById.get(id.toLowerCase())
}

export function isLocalDeviceConnected(id: string): boolean {
  return connections.has(id.toLowerCase())
}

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

function cleanupForward(id: string): void {
  const forward = forwards.get(id)
  if (!forward) return
  forwards.delete(id)
  forward.unregister()
  void forward.close().catch(() => undefined)
}

function invalidateConnection(id: string, reason?: string): void {
  if (connections.has(id) || transportById.has(id)) {
    logLocalMcp('connection_invalidated', { device: shortLogId(id), reason: reason ?? null })
  }
  connections.delete(id)
  transportById.delete(id)
  cleanupForward(id)
  if (defaultDeviceId === id) defaultDeviceId = undefined
}

function invalidateAllConnections(reason?: string): void {
  for (const id of [...connections.keys()]) invalidateConnection(id, reason)
}

export function localPairingChanged(): void {
  generation++
  defaultDeviceId = undefined
  // 新手机接入不应中断其它手机：保留已建立的连接，让心跳继续覆盖。
  // 同一台手机换了 token 时，下一次心跳会 401，并从配对文件读回新 token。
  logLocalMcp('pairing_changed', { generation, keptConnections: connections.size })
}

async function requestRpc<T>(connection: Connection, action: string, payload?: unknown, timeout = 130_000, retried = false, reqId?: string): Promise<T> {
  const { device, host, port } = connection
  const id = reqId ?? randomUUID()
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
              resolve(requestRpc<T>(connection, action, payload, timeout, true, id))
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
async function probeConnection(connection: Connection, quiet = false): Promise<void> {
  const reqId = randomUUID()
  const startedAt = Date.now()
  try {
    await requestRpc(connection, 'get_mcp_info', undefined, PROBE_TIMEOUT_MS, false, reqId)
    if (!quiet) logLocalMcp('probe_ok', {
      reqId,
      host: connection.host,
      port: connection.port,
      transport: connection.transport,
      elapsedMs: Date.now() - startedAt,
    })
  } catch (error) {
    if (!quiet) logLocalMcp('probe_fail', {
      reqId,
      host: connection.host,
      port: connection.port,
      transport: connection.transport,
      elapsedMs: Date.now() - startedAt,
      httpStatus: error instanceof LocalRpcHttpError ? error.status : null,
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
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
async function rediscoverHost(connection: Connection, loaded: PairedDevice, quiet = false): Promise<Connection | undefined> {
  if (process.env.ASSISTS_MCP_DEVICE_HOST?.trim()) return undefined
  if (Date.now() - discoveryAt < DISCOVERY_COOLDOWN_MS) return undefined
  discoveryAt = Date.now()
  if (!quiet) logLocalMcp('rediscover_start', { device: shortLogId(loaded.id), port: connection.port, previousHost: connection.host })
  const host = await discoverLanHost(connection.port, loaded.device.certificateSha256)
  logEvent('local_rediscovery', { port: connection.port, found: host ?? null })
  if (!quiet) logLocalMcp('rediscover_result', { device: shortLogId(loaded.id), port: connection.port, found: host ?? null })
  if (!host || host === connection.host) return undefined
  // 指纹已确认是同一台手机，直接采用；首个 RPC 会完成 token 等最终校验。
  loaded.device.host = host
  try {
    const temp = `${loaded.file}.${randomBytes(8).toString('hex')}.tmp`
    await writeFile(temp, JSON.stringify(loaded.device, null, 2), { mode: 0o600, flag: 'wx' })
    await rename(temp, loaded.file)
  } catch (error) {
    logEvent('local_rediscovery_persist_failed', { host, message: error instanceof Error ? error.message : String(error) })
    logLocalMcp('rediscover_persist_failed', { device: shortLogId(loaded.id), host, error: error instanceof Error ? error.message : String(error) })
  }
  return { device: loaded.device, host, port: connection.port, transport: connection.transport }
}

async function connectLan(loaded: PairedDevice, quiet = false): Promise<Connection> {
  const connection: Connection = {
    device: loaded.device,
    host: process.env.ASSISTS_MCP_DEVICE_HOST?.trim() || loaded.device.host,
    port: loaded.device.port,
    transport: 'lan',
  }
  const logFields = { device: shortLogId(loaded.id), host: connection.host, port: connection.port }
  if (!quiet) logLocalMcp('connect_lan_start', logFields)
  if (!(await reachable(connection.host, connection.port))) {
    if (!quiet) logLocalMcp('connect_lan_unreachable', logFields)
    const rediscovered = await rediscoverHost(connection, loaded, quiet)
    if (rediscovered) return rediscovered
    throw new Error(`Local device ${connection.host}:${connection.port} is unreachable. The phone may have changed networks; pair again or set ASSISTS_MCP_DEVICE_HOST.`)
  }
  const probeStartedAt = Date.now()
  try {
    await probeConnection(connection, quiet)
    if (!quiet) logLocalMcp('connect_lan_ok', { ...logFields, elapsedMs: Date.now() - probeStartedAt })
    return connection
  } catch (error) {
    if (!quiet) logLocalMcp('connect_lan_probe_failed', {
      ...logFields,
      elapsedMs: Date.now() - probeStartedAt,
      httpStatus: error instanceof LocalRpcHttpError ? error.status : null,
      error: error instanceof Error ? error.message : String(error),
    })
    if (error instanceof LocalRpcHttpError) throw error
    const rediscovered = await rediscoverHost(connection, loaded, quiet)
    if (rediscovered) return rediscovered
    throw error
  }
}

async function connectAdb(device: LocalDevice, id: string, serial?: string, quiet = false): Promise<Connection> {
  const requested = serial || process.env.ASSISTS_MCP_ADB_SERIAL?.trim()
  let selected
  if (requested || !device.serial) {
    selected = await selectAdbDevice(requested)
  } else {
    const devices = await listAdbDevices()
    const paired = devices.find((item) => item.serial === device.serial && item.state === 'device')
    const ready = devices.filter((item) => item.state === 'device')
    if (paired) selected = paired
    else if (ready.length === 1) selected = ready[0]!
    else selected = await selectAdbDevice(device.serial)
  }
  if (!quiet) logLocalMcp('connect_adb_selected', { device: shortLogId(id), serial: selected.serial, phonePort: device.port })
  const forward = await forwardAdbPort(selected.serial, device.port)
  cleanupForward(id)
  const unregister = registerLocalCleanup(forward.close)
  forwards.set(id, { close: forward.close, unregister })
  if (!quiet) logLocalMcp('connect_adb_ok', { device: shortLogId(id), serial: selected.serial, forwardPort: forward.port })
  return { device, host: '127.0.0.1', port: forward.port, transport: 'adb' }
}

async function connectDeviceById(id: string, version: number): Promise<Connection> {
  const startedAt = Date.now()
  const mode = getLocalDeviceTransport() ?? 'auto'
  const previous = connectFailureState.get(id)
  const quiet = Boolean(previous && Date.now() - previous.loggedAt < CONNECT_LOG_COOLDOWN_MS)
  if (!quiet) logLocalMcp('connect_start', { device: shortLogId(id), mode })
  try {
    const connection = await openDeviceConnection(id, version, mode, quiet)
    connectFailureState.delete(id)
    logLocalMcp('connect_ok', {
      device: shortLogId(id),
      mode,
      transport: connection.transport,
      host: connection.host,
      port: connection.port,
      elapsedMs: Date.now() - startedAt,
    })
    return connection
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!quiet || previous?.error !== message) {
      logLocalMcp('connect_fail', {
        device: shortLogId(id),
        mode,
        elapsedMs: Date.now() - startedAt,
        error: message,
        retrying: quiet || undefined,
      })
      connectFailureState.set(id, { error: message, loggedAt: Date.now() })
    }
    throw error
  }
}

async function openDeviceConnection(
  id: string,
  version: number,
  mode: 'adb' | 'lan' | 'auto',
  quiet = false,
): Promise<Connection> {
  const all = await listPairedDevices()
  const entries = all.filter((entry) => entry.id === id && (mode === 'auto' || entry.transport === mode))
  if (!all.some((entry) => entry.id === id)) {
    if (!quiet) logLocalMcp('connect_unknown_device', { device: shortLogId(id), mode })
    throw new Error(`Unknown paired device: ${shortDeviceId(id)}. Run pair_device or list_devices first.`)
  }
  if (!entries.length) {
    if (!quiet) logLocalMcp('connect_transport_missing', { device: shortLogId(id), mode, pairedTransports: all.filter((entry) => entry.id === id).map((entry) => entry.transport) })
    throw new Error(`Device ${shortDeviceId(id)} is not paired for ${mode}. Pair it again with --device-transport ${mode}.`)
  }
  if (!quiet) logLocalMcp('connect_candidates', { device: shortLogId(id), mode, transports: entries.map((entry) => entry.transport) })

  const finish = (connection: Connection): Connection => {
    if (version !== generation) throw new Error('Device selection changed. Retry the request.')
    transportById.set(id, connection.transport)
    return connection
  }

  const lanEntry = entries.find((entry) => entry.transport === 'lan')
  if (mode === 'lan') {
    return finish(await connectLan(lanEntry!, quiet))
  }

  const adbEntry = entries.find((entry) => entry.transport === 'adb')
  if (mode === 'adb') {
    return finish(await connectAdb(adbEntry!.device, id, undefined, quiet))
  }

  // auto：优先同一台手机已授权的 ADB，失败再走局域网。
  let lastError: unknown
  if (adbEntry) {
    const requestedSerial = process.env.ASSISTS_MCP_ADB_SERIAL?.trim()
    const ready = (await listAdbDevices().catch(() => []))
      .filter((item) => item.state === 'device' && (!requestedSerial || item.serial === requestedSerial))
    const fileSerial = adbEntry.device.serial
    const serial = fileSerial && ready.some((item) => item.serial === fileSerial)
      ? fileSerial
      : ready.length === 1 ? ready[0]!.serial : undefined
    if (serial) {
      try {
        const connection = await connectAdb(adbEntry.device, id, serial, quiet)
        await requestRpc(connection, 'get_mcp_info', undefined, PROBE_TIMEOUT_MS)
        return finish(connection)
      } catch (error) {
        lastError = error
        if (!quiet) logLocalMcp('connect_adb_fail', {
          device: shortLogId(id),
          serial,
          error: error instanceof Error ? error.message : String(error),
        })
        cleanupForward(id)
      }
    } else if (!quiet) {
      logLocalMcp('connect_adb_skip', {
        device: shortLogId(id),
        readyAdbDevices: ready.map((item) => item.serial),
        pairedSerial: fileSerial ?? null,
      })
    }
  }
  if (lanEntry) return finish(await connectLan(lanEntry, quiet))
  const detail = lastError instanceof Error ? `: ${lastError.message}` : ''
  throw new Error(`Device ${shortDeviceId(id)} is unreachable over ADB${detail}. Pair it over LAN to enable fallback.`)
}

function getConnection(id: string, asDefault: boolean): Promise<Connection> {
  if (asDefault) defaultDeviceId = id
  const cached = connections.get(id)
  if (cached) return cached

  const version = generation
  const pending = connectDeviceById(id, version).then((connection) => {
    if (asDefault) {
      defaultDeviceId = id
      if (!process.env.ASSISTS_MCP_DEVICE_ID?.trim() && !process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()) {
        logLocalMcp('selection_saved', { device: shortLogId(id), source: 'auto_connect' })
        void saveSelection(id).catch(() => undefined)
      }
    }
    return connection
  }).catch((error) => {
    if (connections.get(id) === pending) {
      connections.delete(id)
      transportById.delete(id)
    }
    if (defaultDeviceId === id && !connections.has(id)) defaultDeviceId = undefined
    throw error
  })
  connections.set(id, pending)
  return pending
}

export async function localRpc<T>(action: string, payload?: unknown, device?: string): Promise<T> {
  const id = await resolveDeviceId(device)
  const reqId = randomUUID()
  const logFields = { reqId, device: shortLogId(id), action, requestedDevice: shortLogId(device) }
  logLocalMcp('rpc_start', logFields)
  const startedAt = Date.now()
  return serialized(id, async () => {
    const version = generation
    const connection = getConnection(id, !device?.trim())
    try {
      const result = await requestRpc<T>(await connection, action, payload, 130_000, false, reqId)
      logLocalMcp('rpc_ok', { ...logFields, elapsedMs: Date.now() - startedAt })
      return result
    } catch (error) {
      if (version === generation) invalidateConnection(id, action)
      logLocalMcp('rpc_error', {
        ...logFields,
        elapsedMs: Date.now() - startedAt,
        httpStatus: error instanceof LocalRpcHttpError ? error.status : null,
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  })
}

/** 指定设备的连接信息（含实际 transport），供 get_connection_status 使用。 */
export async function localDeviceInfo(device?: string): Promise<{
  id: string
  transport?: 'adb' | 'lan'
  info: unknown
}> {
  const id = await resolveDeviceId(device)
  const info = await localRpc('get_mcp_info', undefined, device)
  return { id, transport: transportById.get(id), info }
}

/** 撤销配对后如果由另一个进程重新配对，正在运行的连接仍然握着旧 token：读回配对文件里的最新值。 */
async function diskToken(device: LocalDevice): Promise<string | undefined> {
  const entries = await listPairedDevices()
  const id = device.certificateSha256.toLowerCase()
  return entries.find((entry) => entry.id === id && entry.transport === device.transport)?.device.token
}

async function heartbeatConnection(id: string, sessionId: string, offline: boolean, asDefault: boolean): Promise<void> {
  const version = generation
  const target = await getConnection(id, asDefault)
  const transport = transportById.get(id) ?? target.transport
  const logFields = { device: shortLogId(id), transport, sessionId, offline }
  const retryHeartbeat = (): Promise<void> =>
    requestRpc(target, 'connection_heartbeat', { sessionId, transport, offline }, HEARTBEAT_TIMEOUT_MS)
  try {
    await retryHeartbeat()
    if (offline) {
      if (heartbeatStatus.get(id)?.ok) logLocalMcp('heartbeat_offline', logFields)
      heartbeatStatus.delete(id)
      return
    }
    const previous = heartbeatStatus.get(id)
    const changed = !previous || !previous.ok || previous.transport !== transport
    heartbeatStatus.set(id, { ok: true, transport })
    if (changed) {
      logLocalMcp(previous ? 'heartbeat_recovered' : 'heartbeat_connected', {
        ...logFields,
        previousError: previous?.error ?? null,
      })
    }
  } catch (error) {
    const status = error instanceof LocalRpcHttpError ? error.status : null
    if (status === 401) {
      const token = await diskToken(target.device).catch(() => undefined)
      if (token && token !== target.device.token) {
        target.device.token = token
        logLocalMcp('heartbeat_token_refreshed', logFields)
        await retryHeartbeat()
        heartbeatStatus.set(id, { ok: true, transport })
        logLocalMcp('heartbeat_recovered', { ...logFields, previousError: 'HTTP 401' })
        return
      }
    }
    const message = error instanceof Error ? error.message : String(error)
    const previous = heartbeatStatus.get(id)
    const changed = !previous || previous.ok || previous.error !== message || previous.transport !== transport
    heartbeatStatus.set(id, { ok: false, transport, error: message })
    if (changed) {
      logLocalMcp('heartbeat_fail', { ...logFields, httpStatus: status, error: message })
    }
    if (!(error instanceof LocalRpcHttpError) && version === generation) invalidateConnection(id, 'heartbeat')
    throw error
  }
}

/**
 * 心跳覆盖所有已建立的设备连接：每台被 MCP 用过的手机都保持「已连接」。
 * 还没有任何连接时先连默认设备；设备本身不支持心跳（旧手机端 400）不影响其余设备。
 */
export async function localHeartbeat(sessionId: string, offline = false): Promise<void> {
  const cached = [...connections.keys()]
  if (offline) {
    // 退出时只通知已经建立的连接，避免为了发离线再新建一条。
    if (!cached.length) return
    let firstError: unknown
    for (const id of cached) {
      try { await heartbeatConnection(id, sessionId, true, false) }
      catch (error) { firstError ??= error }
    }
    if (firstError) throw firstError
    return
  }

  // 心跳同时覆盖「已建立的连接」和「当前默认设备」：
  // 新手机 enroll 切换默认设备后，旧手机连接保持，新手机也会被连上。
  let defaultId: string | undefined
  try {
    defaultId = await resolveDeviceId(undefined)
  } catch (error) {
    if (!cached.length) throw error
    // 多设备且无默认选择等情况：已有连接继续心跳，不中断。
    logLocalMcp('heartbeat_default_resolve_failed', { error: error instanceof Error ? error.message : String(error) })
  }
  const ids = [...new Set([...cached, ...(defaultId ? [defaultId] : [])])]
  let firstError: unknown
  for (const id of ids) {
    try { await heartbeatConnection(id, sessionId, false, id === defaultId) }
    catch (error) { firstError ??= error }
  }
  if (firstError) throw firstError
}
