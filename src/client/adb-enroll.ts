/**
 * ADB 自动接入：已授权 ADB 的设备不再需要二维码。
 *
 * 通道是 adb forward 到手机本机回环的 /enroll_local：能建立 forward 说明电脑的 adb key
 * 已经在手机上授权，等价于一次用户确认；手机端只接受来自 127.0.0.1 的该请求。
 */

import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { forwardAdbPort, selectAdbDevice } from './adb-device.js'
import { fetchPhoneIdentity } from './phone-discovery.js'
import { saveDeviceRecord } from './local-devices.js'
import { PHONE_RPC_PORT } from '../daemon/paths.js'

const PORT_CANDIDATES = 5

export type AdbEnrollResult = {
  deviceId: string
  serial: string
  model: string | null
  port: number
}

export async function enrollOverAdb(): Promise<AdbEnrollResult> {
  const selected = await selectAdbDevice()
  let lastError = 'No local MCP server reachable over ADB'

  for (let offset = 0; offset < PORT_CANDIDATES; offset++) {
    const targetPort = PHONE_RPC_PORT + offset
    const forward = await forwardAdbPort(selected.serial, targetPort).catch(() => undefined)
    if (!forward) continue
    try {
      const identity = await fetchPhoneIdentity('127.0.0.1', forward.port)
      if (!identity.certificatePem || !identity.certSha256) {
        lastError = `Port ${targetPort} is not an AssistsX local MCP server`
        continue
      }
      const token = randomBytes(32).toString('base64url')
      const response = await fetch(`http://127.0.0.1:${forward.port}/enroll_local`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, name: hostname().slice(0, 80) }),
        signal: AbortSignal.timeout(4_000),
      })
      if (!response.ok) {
        lastError = `Phone rejected ADB enroll: HTTP ${response.status}`
        continue
      }
      const info = identity.info ?? {}
      const port = typeof info.port === 'number' ? info.port : targetPort
      const { id } = await saveDeviceRecord({
        transport: 'adb',
        host: '127.0.0.1',
        port,
        certificate: identity.certificatePem,
        certificateSha256: identity.certSha256,
        token,
        serial: selected.serial,
        ...(typeof info.deviceKey === 'string' ? { deviceKey: info.deviceKey } : {}),
        ...(typeof info.model === 'string' ? { model: info.model } : {}),
        ...(typeof info.name === 'string' ? { name: info.name } : {}),
      })
      return {
        deviceId: id,
        serial: selected.serial,
        model: typeof info.model === 'string' ? info.model : null,
        port,
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    } finally {
      await forward.close().catch(() => undefined)
    }
  }
  throw new Error(`ADB auto-enroll failed: ${lastError}`)
}
