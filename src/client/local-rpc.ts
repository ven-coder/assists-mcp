import { createHash, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { request } from 'node:https'
import { homedir } from 'node:os'
import path from 'node:path'
import { getLocalDeviceTransport } from '../config.js'
import { forwardAdbPort, listAdbDevices, selectAdbDevice } from './adb-device.js'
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

let devicePromise: Promise<{ device: LocalDevice; host: string; port: number }> | undefined
let currentForward: (() => Promise<void>) | undefined
let unregisterForward: (() => void) | undefined
let autoDeviceId: string | undefined
let generation = 0
let actualTransport: 'adb' | 'lan' | undefined

class LocalRpcHttpError extends Error {}

export function getActualLocalTransport(): 'adb' | 'lan' | undefined { return actualTransport }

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

async function loadDevice(): Promise<LocalDevice> {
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
  return device
}

async function connectCandidate(device: LocalDevice, transport: 'adb' | 'lan', serial?: string): Promise<{ device: LocalDevice; host: string; port: number }> {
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

async function requestRpc<T>({ device, host, port }: { device: LocalDevice; host: string; port: number }, action: string, payload?: unknown, timeout = 130_000): Promise<T> {
  const id = randomUUID()
  const body = JSON.stringify({ version: 1, id, action, payload: payload ?? null })
  return new Promise<T>((resolve, reject) => {
    const req = request({
      hostname: host, port, path: '/rpc', method: 'POST', ca: device.certificate,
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
        try {
          if (response.statusCode !== 200) throw new LocalRpcHttpError(`Local device returned HTTP ${response.statusCode}`)
          const result = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { version: number; id: string; ok: boolean; data?: T; error?: string }
          if (result.version !== 1 || result.id !== id) throw new Error('Invalid local device response.')
          if (!result.ok) throw new Error(result.error || 'Local device request failed.')
          resolve(result.data as T)
        } catch (error) { reject(error) }
      })
    })
    req.on('timeout', () => req.destroy(new Error('Local device request timed out.')))
    req.on('error', reject)
    req.end(body)
  })
}

async function connectDevice(version: number): Promise<{ device: LocalDevice; host: string; port: number }> {
  const mode = getLocalDeviceTransport()
  if (mode !== 'auto') {
    const device = await loadDevice()
    const connection = await connectCandidate(device, device.transport)
    if (version !== generation) throw new Error('Device selection changed. Retry the request.')
    actualTransport = device.transport
    return connection
  }
  const explicit = process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()
  const dir = path.join(homedir(), '.config', 'assists-mcp', 'devices')
  const files = explicit ? [explicit] : (await readdir(dir).catch(() => [] as string[]))
    .filter((name) => /-(adb|lan)\.json$/.test(name)).map((name) => path.join(dir, name))
  const id = process.env.ASSISTS_MCP_DEVICE_ID?.trim().toLowerCase() || autoDeviceId || (explicit ? undefined : await selectedDevice(files))
  const devices = (await Promise.all(files.map(readDevice))).filter((device) => !id || device.certificateSha256.toLowerCase().startsWith(id))
  if (!devices.length) throw new Error('No paired local device found. Run pair_device to pair a device.')
  const requestedSerial = process.env.ASSISTS_MCP_ADB_SERIAL?.trim()
  const adbDevices = await listAdbDevices().catch(() => [])
  const ready = adbDevices.filter((item) => item.state === 'device' && (!requestedSerial || item.serial === requestedSerial))
  const adbCandidates = devices.filter((device) => device.transport === 'adb' && device.serial && ready.some((item) => item.serial === device.serial))
    .map((device) => ({ device, serial: device.serial! }))
  if (!adbCandidates.length && ready.length === 1) {
    for (const device of devices) adbCandidates.push({ device, serial: ready[0].serial })
  }
  const identities = new Set(adbCandidates.map((item) => item.device.certificateSha256.toLowerCase()))
  if (identities.size > 1 || (ready.length > 1 && !adbCandidates.length)) throw new Error('Multiple devices found. Set ASSISTS_MCP_DEVICE_ID and ASSISTS_MCP_ADB_SERIAL to choose one.')
  let chosenId = autoDeviceId || [...identities][0]
  for (const candidate of adbCandidates) {
    chosenId = candidate.device.certificateSha256.toLowerCase()
    try {
      const connection = await connectCandidate(candidate.device, 'adb', candidate.serial)
      await requestRpc(connection, 'get_mcp_info', undefined, 5_000)
      if (version !== generation) throw new Error('Device selection changed. Retry the request.')
      autoDeviceId = chosenId
      actualTransport = 'adb'
      return connection
    } catch { cleanupForward() }
  }
  const lan = devices.filter((device) => device.transport === 'lan' && (!chosenId || device.certificateSha256.toLowerCase() === chosenId))
  if (lan.length > 1) throw new Error('Multiple paired LAN devices found. Set ASSISTS_MCP_DEVICE_ID to choose one.')
  if (!lan.length) throw new Error('No reachable ADB device or matching paired LAN device. Pair this device over LAN to enable fallback.')
  const connection = await connectCandidate(lan[0], 'lan')
  await requestRpc(connection, 'get_mcp_info', undefined, 5_000)
  if (version !== generation) throw new Error('Device selection changed. Retry the request.')
  autoDeviceId = lan[0].certificateSha256.toLowerCase()
  actualTransport = 'lan'
  return connection
}

async function getConnection(): Promise<{ device: LocalDevice; host: string; port: number }> {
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
  const version = generation
  const connection = getConnection()
  try { return await requestRpc<T>(await connection, action, payload) }
  catch (error) { if (version === generation) invalidateConnection(); throw error }
}

/** 心跳不支持的旧手机端返回 HTTP 400，不应使现有连接失效。 */
export async function localHeartbeat(sessionId: string, offline = false): Promise<void> {
  if (offline && !devicePromise) return
  const version = generation
  const connection = getConnection()
  try {
    const target = await connection
    const transport = actualTransport
    if (!transport) return
    await requestRpc(target, 'connection_heartbeat', { sessionId, transport, offline }, 4_000)
  } catch (error) {
    if (!(error instanceof LocalRpcHttpError) && version === generation) invalidateConnection()
    throw error
  }
}
