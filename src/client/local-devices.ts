/**
 * 本地配对设备清单与目标解析。
 *
 * 身份模型（三层各管一件事）：
 * - deviceKey（手机 ANDROID_ID）→ 稳定身份、去重、展示；
 * - certificateSha256 → 传输层校验手机身份（换网 / 换 IP 靠它重发现）；
 * - token → 手机识别「是哪台电脑在调我」，支持单独断开。
 *
 * 兼容旧版：没有 deviceKey 的记录仍以证书指纹作为 ID。
 */

import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { devicesDirectory } from '../daemon/paths.js'
import { getLocalDeviceTransport } from '../config.js'
import { readSavedSelection, saveSelection } from './local-selection.js'
import { logLocalMcp, shortLogId } from '../utils/local-mcp-logger.js'

export type LocalTransportName = 'adb' | 'lan'

export type LocalDevice = {
  transport: LocalTransportName
  host: string
  port: number
  certificate: string
  certificateSha256: string
  token: string
  serial?: string
  /** 手机稳定身份（ANDROID_ID）；旧记录没有该字段。 */
  deviceKey?: string
  /** 展示用：机型 / 设备名。 */
  model?: string
  name?: string
  updatedAt?: number
}

export type PairedDevice = {
  /** 稳定设备 ID：有 deviceKey 时为其哈希，否则为证书指纹 */
  id: string
  transport: LocalTransportName
  device: LocalDevice
  file: string
}

export type PairedDeviceSummary = {
  id: string
  serial: string | null
  transports: LocalTransportName[]
  lanHost: string | null
  lanPort: number | null
  deviceKey: string | null
  model: string | null
  name: string | null
}

export function devicesDirectoryPath(): string {
  return devicesDirectory()
}

export function shortDeviceId(id: string): string {
  return id.slice(0, 12)
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

/** 有 deviceKey 用稳定哈希，否则退回证书指纹（旧记录）。 */
export function deviceIdOf(device: LocalDevice): string {
  return device.deviceKey ? sha256Hex(device.deviceKey) : device.certificateSha256.toLowerCase()
}

function isTransport(value: unknown): value is LocalTransportName {
  return value === 'adb' || value === 'lan'
}

/** 读取并校验单个配对文件；损坏或旧格式直接抛错。 */
export async function readDevice(file: string): Promise<LocalDevice> {
  let device: LocalDevice
  try { device = JSON.parse(await readFile(file, 'utf8')) as LocalDevice }
  catch { throw new Error('Local device is not paired. Complete pairing before connecting.') }
  if (!isTransport(device.transport) ||
      typeof device.host !== 'string' || !device.host.trim() ||
      !Number.isInteger(device.port) || device.port < 1 || device.port > 65535 ||
      typeof device.certificate !== 'string' || !device.certificate.includes('BEGIN CERTIFICATE') ||
      typeof device.certificateSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(device.certificateSha256) ||
      typeof device.token !== 'string' || device.token.length < 32 ||
      (device.deviceKey !== undefined && (typeof device.deviceKey !== 'string' || !device.deviceKey.trim()))) {
    throw new Error('Local device configuration is invalid.')
  }
  return device
}

async function deviceFiles(): Promise<string[]> {
  const explicit = process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()
  if (explicit) return [explicit]
  const directory = devicesDirectory()
  const names = await readdir(directory).catch(() => [] as string[])
  return names
    .filter((name) => /^[a-f0-9]{64}-(?:adb|lan)\.json$/i.test(name))
    .map((name) => path.join(directory, name))
}

/** 列出全部可用配对记录（同一台手机的 adb / lan 各一条，id 相同）。 */
export async function listPairedDevices(): Promise<PairedDevice[]> {
  const entries: PairedDevice[] = []
  for (const file of await deviceFiles()) {
    try {
      const device = await readDevice(file)
      entries.push({ id: deviceIdOf(device), transport: device.transport, device, file })
    } catch (error) {
      // 损坏或缺字段的旧记录不参与选择；记下文件名前缀方便定位。
      logLocalMcp('pairing_file_invalid', {
        file: path.basename(file),
        id: shortLogId(path.basename(file)),
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return entries
}

function uniqueIds(entries: PairedDevice[]): string[] {
  return [...new Set(entries.map((entry) => entry.id))]
}

async function writeDeviceFile(device: LocalDevice): Promise<string> {
  const directory = process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()
    ? path.dirname(process.env.ASSISTS_MCP_DEVICE_CONFIG.trim())
    : devicesDirectory()
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const id = deviceIdOf(device)
  const file = process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim() ||
    path.join(directory, `${id}-${device.transport}.json`)
  const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temp, `${JSON.stringify({ ...device, updatedAt: Date.now() }, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  await rename(temp, file)
  return file
}

export type EnrollPayload = {
  deviceKey: string
  model?: string
  name?: string
  certificate: string
  port: number
  token: string
  host: string
  serial?: string
}

/**
 * 手机主动连接时调用：按 deviceKey 幂等落盘。
 * - 同一台手机重复连接只更新证书 / token / 地址，不产生新记录；
 * - 证书换了（重装 App）也只更新 pin，不新建设备；
 * - 旧版以证书指纹命名的记录会被迁移并删除。
 */
export async function enrollLanDevice(payload: EnrollPayload): Promise<{ id: string; file: string }> {
  const deviceKey = payload.deviceKey?.trim()
  if (!deviceKey || deviceKey.length < 6 || deviceKey.length > 128 || /[\\/\s]/.test(deviceKey)) {
    throw new Error('Invalid device key')
  }
  if (typeof payload.certificate !== 'string' || !payload.certificate.includes('BEGIN CERTIFICATE')) {
    throw new Error('Invalid device certificate')
  }
  if (!Number.isInteger(payload.port) || payload.port < 1 || payload.port > 65535) {
    throw new Error('Invalid device port')
  }
  if (typeof payload.token !== 'string' || !/^[A-Za-z0-9_-]{32,}$/.test(payload.token)) {
    throw new Error('Invalid device token')
  }
  const certificateSha256 = sha256Hex(Buffer.from(
    payload.certificate.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, ''),
    'base64',
  ))
  const device: LocalDevice = {
    transport: 'lan',
    host: payload.host,
    port: payload.port,
    certificate: payload.certificate,
    certificateSha256,
    token: payload.token,
    ...(payload.serial ? { serial: payload.serial } : {}),
    deviceKey,
    ...(payload.model ? { model: payload.model } : {}),
    ...(payload.name ? { name: payload.name } : {}),
  }
  const id = deviceIdOf(device)
  const file = await writeDeviceFile(device)

  // 迁移：旧版用证书指纹命名，enroll 后同一台手机只保留新记录。
  const legacy = path.join(path.dirname(file), `${certificateSha256}-lan.json`)
  if (path.resolve(legacy) !== path.resolve(file)) await unlink(legacy).catch(() => undefined)
  logLocalMcp('enroll_lan_saved', {
    device: shortLogId(id),
    host: payload.host,
    port: payload.port,
    model: payload.model ?? null,
    name: payload.name ?? null,
    deviceKey: shortLogId(deviceKey),
  })
  await selectEnrolledDevice(id)
  return { id, file }
}

/**
 * 用户主动接入的这台手机就是接下来的操作对象：与扫码配对一致，把它设为默认设备，
 * 否则 daemon 会继续连原来的默认手机，手机端「已配对电脑」会一直显示未连接。
 */
async function selectEnrolledDevice(id: string): Promise<void> {
  if (process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()) {
    logLocalMcp('selection_skipped', { device: shortLogId(id), reason: 'explicit_device_config' })
    return
  }
  await saveSelection(id).catch(() => undefined)
  logLocalMcp('selection_changed', { device: shortLogId(id), source: 'enroll' })
}

/** 直接写入一条设备记录（ADB 自动接入等场景）。 */
export async function saveDeviceRecord(device: LocalDevice): Promise<{ id: string; file: string }> {
  const file = await writeDeviceFile(device)
  const id = deviceIdOf(device)
  logLocalMcp('device_record_saved', {
    device: shortLogId(id),
    transport: device.transport,
    host: device.host,
    port: device.port,
    serial: device.serial ?? null,
    deviceKey: shortLogId(device.deviceKey),
  })
  await selectEnrolledDevice(id)
  return { id, file }
}

/** 删除某台手机的全部本地记录（adb + lan）。 */
export async function forgetDevice(requested: string): Promise<number> {
  const entries = await listPairedDevices()
  const wanted = requested.trim().toLowerCase()
  const matched = entries.filter((entry) =>
    entry.id.startsWith(wanted) ||
    entry.device.serial?.toLowerCase() === wanted ||
    entry.device.deviceKey?.toLowerCase() === wanted ||
    entry.device.model?.toLowerCase() === wanted ||
    entry.device.name?.toLowerCase() === wanted,
  )
  const ids = new Set(matched.map((entry) => entry.id))
  if (ids.size > 1) {
    throw new Error(`"${requested}" matches multiple devices (${[...ids].map(shortDeviceId).join(', ')}).`)
  }
  for (const entry of matched) await unlink(entry.file).catch(() => undefined)
  logLocalMcp('forget_device', {
    requested: requested,
    matchedIds: [...ids].map((id) => shortLogId(id)),
    removedFiles: matched.length,
  })
  const selection = await readSavedSelection().catch(() => undefined)
  if (selection && ids.has(selection)) {
    await unlink(path.join(devicesDirectory(), 'selection.json')).catch(() => undefined)
  }
  return matched.length
}

/**
 * 清理同一设备 / 传输的重复记录（历史版本每次配对都会新增文件）。
 * 保留 updatedAt 最新（缺失时按 mtime）的一条。
 */
export async function dedupePairedDevices(): Promise<number> {
  const entries = await listPairedDevices()
  const groups = new Map<string, PairedDevice[]>()
  for (const entry of entries) {
    const key = `${entry.id}-${entry.transport}`
    groups.set(key, [...(groups.get(key) ?? []), entry])
  }
  let removed = 0
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const ranked = await Promise.all(group.map(async (entry) => {
      const info = await stat(entry.file).catch(() => undefined)
      return { entry, at: entry.device.updatedAt ?? info?.mtimeMs ?? 0 }
    }))
    ranked.sort((a, b) => b.at - a.at)
    for (const item of ranked.slice(1)) {
      await unlink(item.entry.file).catch(() => undefined)
      removed++
    }
  }
  if (removed) logLocalMcp('dedupe_paired_devices', { removed })
  return removed
}

/** 解析未显式指定时的默认设备。 */
export async function resolveDefaultDeviceId(): Promise<string> {
  const entries = await listPairedDevices()
  const mode = getLocalDeviceTransport() ?? 'auto'
  const candidates = mode === 'auto' ? entries : entries.filter((entry) => entry.transport === mode)
  if (!candidates.length) throw new Error('Local device is not paired. Complete pairing before connecting.')

  const configured = process.env.ASSISTS_MCP_DEVICE_ID?.trim().toLowerCase()
  if (configured) {
    const matched = uniqueIds(candidates.filter((entry) => entry.id.startsWith(configured)))
    if (matched.length === 1) return matched[0]!
    if (matched.length > 1) {
      throw new Error(`ASSISTS_MCP_DEVICE_ID=${configured} matches multiple paired devices (${matched.map(shortDeviceId).join(', ')}).`)
    }
    throw new Error(`No paired device matches ASSISTS_MCP_DEVICE_ID=${configured}.`)
  }
  if (process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()) return candidates[0]!.id

  const saved = await readSavedSelection()
  if (saved && candidates.some((entry) => entry.id === saved)) return saved

  const ids = uniqueIds(candidates)
  if (ids.length === 1) return ids[0]!
  throw new Error(
    `Multiple paired devices found: ${ids.map(shortDeviceId).join(', ')}. ` +
      'Pass device (ADB serial, device key, model or paired device ID) or set ASSISTS_MCP_DEVICE_ID.',
  )
}

/**
 * 把工具参数解析为配对设备 ID：先按 ADB serial / deviceKey 精确匹配，再按 ID 前缀 / 机型匹配。
 * 解析阶段不限制 transport，便于在 lan 模式下仍用 adb 配对记录里的 serial 选中同一台手机。
 */
export async function resolveDeviceId(requested?: string): Promise<string> {
  const wanted = requested?.trim()
  if (!wanted) return resolveDefaultDeviceId()

  const entries = await listPairedDevices()
  if (!entries.length) throw new Error('Local device is not paired. Complete pairing before connecting.')

  const lower = wanted.toLowerCase()
  const exact = entries.filter((entry) =>
    entry.device.serial?.toLowerCase() === lower ||
    entry.device.deviceKey?.toLowerCase() === lower ||
    entry.device.model?.toLowerCase() === lower ||
    entry.device.name?.toLowerCase() === lower,
  )
  const matched = exact.length ? exact : entries.filter((entry) => entry.id.startsWith(lower))
  if (!matched.length) {
    throw new Error(`Unknown device: ${wanted}. Use list_devices to see paired serials, device keys and device IDs.`)
  }
  const ids = uniqueIds(matched)
  if (ids.length > 1) {
    throw new Error(
      `Device "${wanted}" matches multiple paired devices (${ids.map(shortDeviceId).join(', ')}). ` +
        'Pass the ADB serial, device key or a longer device ID.',
    )
  }
  return ids[0]!
}

/** 合并同一台手机的多条配对记录，供 list_devices / 状态查询展示。 */
export function summarizePairedDevices(entries: PairedDevice[]): PairedDeviceSummary[] {
  const groups = new Map<string, PairedDeviceSummary>()
  for (const entry of entries) {
    const current = groups.get(entry.id) ?? {
      id: shortDeviceId(entry.id),
      serial: entry.device.serial ?? null,
      transports: [],
      lanHost: null,
      lanPort: null,
      deviceKey: entry.device.deviceKey ? entry.device.deviceKey.slice(0, 8) : null,
      model: entry.device.model ?? null,
      name: entry.device.name ?? null,
    }
    if (!current.transports.includes(entry.transport)) current.transports.push(entry.transport)
    if (!current.serial && entry.device.serial) current.serial = entry.device.serial
    if (entry.transport === 'lan') {
      current.lanHost = entry.device.host
      current.lanPort = entry.device.port
    }
    if (!current.model && entry.device.model) current.model = entry.device.model
    if (!current.name && entry.device.name) current.name = entry.device.name
    groups.set(entry.id, current)
  }
  return [...groups.values()].sort((a, b) => a.id.localeCompare(b.id))
}
