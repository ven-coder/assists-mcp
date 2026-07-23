/**
 * 上次成功连接的设备持久化
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { DeviceInfo } from './types.js'

const STORE_DIR = join(homedir(), '.assists-mcp')
const STORE_FILE = join(STORE_DIR, 'last-device.json')

export async function loadLastDevice(): Promise<DeviceInfo | null> {
  try {
    const raw = await readFile(STORE_FILE, 'utf8')
    const data = JSON.parse(raw) as DeviceInfo
    if (!data?.deviceId || !data?.host || !data?.port || !data?.baseUrl) {
      return null
    }
    return {
      ...data,
      discoverySource: data.discoverySource ?? 'stored',
    }
  } catch {
    return null
  }
}

export async function saveLastDevice(device: DeviceInfo): Promise<void> {
  await mkdir(STORE_DIR, { recursive: true })
  const payload: DeviceInfo = {
    deviceId: device.deviceId,
    deviceName: device.deviceName,
    host: device.host,
    port: device.port,
    baseUrl: device.baseUrl,
    protocolVersion: device.protocolVersion,
    discoverySource: 'stored',
  }
  await writeFile(STORE_FILE, JSON.stringify(payload, null, 2), 'utf8')
}
