import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { pairingStatus } from '../client/local-pair-ui.js'
import { getLocalDeviceTransport } from '../config.js'
import { errResult, okResult } from '../utils/mcp-response.js'
import { selectAdbDevice } from '../client/adb-device.js'
import { enrollOverAdb } from '../client/adb-enroll.js'
import { shortDeviceId } from '../client/local-devices.js'
import { localPairingChanged } from '../client/local-rpc.js'
import { retryLocalHeartbeat } from '../client/local-heartbeat.js'
import { logLocalMcp, shortLogId } from '../utils/local-mcp-logger.js'

export function registerPairDevice(server: McpServer): void {
  server.registerTool('pair_device', {
    title: 'Pair a local AssistsX device',
    description:
      'Pair a phone in local mode. ADB: authorized devices are enrolled automatically, no code or QR needed. ' +
      'LAN: the phone initiates the connection from AssistsX → MCP → 附近电脑, so start returns instructions. ' +
      'A QR pairing page remains available as a fallback through the CLI "assists-mcp pair".',
    inputSchema: { action: z.enum(['start', 'status']).default('start'), transport: z.enum(['adb', 'lan']).optional() },
  }, async ({ action, transport: requested }) => {
    try {
      if (action === 'status') return okResult(pairingStatus())
      const transport = getLocalDeviceTransport()
      if (!transport) throw new Error('Pairing is only available in local mode.')
      logLocalMcp('pair_start', { transport, requested: requested ?? null })
      if (transport === 'auto') {
        if (requested === 'lan') {
          logLocalMcp('pair_lan_waiting', { hint: 'nearby_computer' })
          return okResult({
            status: 'waiting',
            transport: 'lan',
            hint: 'Open AssistsX → MCP → 附近电脑 and tap Connect. No QR code is needed.',
          })
        }
        let selected: 'adb' | 'lan' = 'adb'
        try { await selectAdbDevice(process.env.ASSISTS_MCP_ADB_SERIAL?.trim() || undefined) }
        catch (error) {
          if (error instanceof Error && /Multiple ADB devices/.test(error.message)) throw error
          selected = 'lan'
        }
        if (selected === 'lan') {
          logLocalMcp('pair_lan_waiting', { hint: 'no_ready_adb_device' })
          return okResult({
            status: 'waiting',
            transport: 'lan',
            hint: 'Open AssistsX → MCP → 附近电脑 and tap Connect. No QR code is needed.',
          })
        }
        const result = await enrollOverAdb()
        localPairingChanged()
        retryLocalHeartbeat()
        logLocalMcp('pair_ok', { transport: 'adb', device: shortLogId(result.deviceId), serial: result.serial })
        return okResult({
          status: 'paired',
          transport: 'adb',
          deviceId: shortDeviceId(result.deviceId),
          serial: result.serial,
          model: result.model,
        })
      }
      if (requested && requested !== transport) throw new Error('Pairing transport must match the configured device transport.')
      if (transport === 'adb') {
        const result = await enrollOverAdb()
        localPairingChanged()
        retryLocalHeartbeat()
        logLocalMcp('pair_ok', { transport: 'adb', device: shortLogId(result.deviceId), serial: result.serial })
        return okResult({
          status: 'paired',
          transport: 'adb',
          deviceId: shortDeviceId(result.deviceId),
          serial: result.serial,
          model: result.model,
        })
      }
      return okResult({
        status: 'waiting',
        transport: 'lan',
        hint: 'Open AssistsX → MCP → 附近电脑 and tap Connect. No QR code is needed.',
      })
    } catch (error) {
      logLocalMcp('pair_fail', { error: error instanceof Error ? error.message : String(error) })
      return errResult(error)
    }
  })
}
