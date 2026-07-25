/**
 * cloud 模式：用户设备列表 / 激活 / 当前激活设备
 */

import { ensureAuthenticated } from '../auth/ensure-auth.js'
import { serverFetchJson } from '../auth/server-client.js'

export type CloudDevice = {
  id: number
  owner_admin_user_id: number
  device_uid: string
  display_name: string
  model: string | null
  app_version: string | null
  online: boolean
  last_seen_at: string | null
  created_at: string
  updated_at: string
}

export type CloudDeviceSummary = {
  index: number
  id: number
  deviceUid: string
  displayName: string
  model: string | null
  appVersion: string | null
  online: boolean
  lastSeenAt: string | null
}

function toSummary(device: CloudDevice, index: number): CloudDeviceSummary {
  return {
    index,
    id: device.id,
    deviceUid: device.device_uid,
    displayName: device.display_name,
    model: device.model,
    appVersion: device.app_version,
    online: device.online,
    lastSeenAt: device.last_seen_at,
  }
}

/** GET /api/devices */
export async function listCloudDevices(options?: {
  onlineOnly?: boolean
}): Promise<CloudDeviceSummary[]> {
  await ensureAuthenticated()
  const devices = await serverFetchJson<CloudDevice[]>('/api/devices')
  const filtered = options?.onlineOnly
    ? devices.filter((d) => d.online)
    : devices
  return filtered.map((d, index) => toSummary(d, index))
}

/** POST /api/devices/:id/activate */
export async function activateCloudDevice(deviceId: number): Promise<CloudDeviceSummary> {
  await ensureAuthenticated()
  const device = await serverFetchJson<CloudDevice>(
    `/api/devices/${deviceId}/activate`,
    { method: 'POST' },
  )
  return toSummary(device, 0)
}

/** GET /api/devices/active */
export async function getActiveCloudDevice(): Promise<CloudDeviceSummary | null> {
  await ensureAuthenticated()
  const device = await serverFetchJson<CloudDevice | null>('/api/devices/active')
  if (!device) {
    return null
  }
  return toSummary(device, 0)
}

export async function resolveCloudDeviceRef(args: {
  deviceId?: string
  deviceName?: string
  index?: number
}): Promise<number> {
  const devices = await listCloudDevices()
  if (!devices.length) {
    throw new Error('No devices registered on assists-server.')
  }

  if (args.deviceId != null) {
    const id = parseInt(args.deviceId, 10)
    if (!Number.isNaN(id)) {
      const byId = devices.find((d) => d.id === id)
      if (byId) {
        return byId.id
      }
    }
    const byUid = devices.find((d) => d.deviceUid === args.deviceId)
    if (byUid) {
      return byUid.id
    }
    throw new Error(`Device not found: ${args.deviceId}`)
  }

  if (args.index != null) {
    const hit = devices[args.index]
    if (!hit) {
      throw new Error(`Device index out of range: ${args.index}`)
    }
    return hit.id
  }

  if (args.deviceName?.trim()) {
    const needle = args.deviceName.trim().toLowerCase()
    const hit = devices.find((d) =>
      d.displayName.toLowerCase().includes(needle),
    )
    if (!hit) {
      throw new Error(`Device not found by name: ${args.deviceName}`)
    }
    return hit.id
  }

  throw new Error('Provide deviceId, deviceName, or index')
}
