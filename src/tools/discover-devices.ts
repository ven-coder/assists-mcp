/**
 * MCP tool: discover_devices — 扫描局域网内开启本地 MCP 的手机。
 *
 * 只做信息展示：真正的接入是手机端「附近电脑 → 连接」，电脑不需要、也不应该在这里建立信任。
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { discoverPhones } from '../client/phone-discovery.js'
import { listPairedDevices, sha256Hex } from '../client/local-devices.js'
import { errResult, okResult } from '../utils/mcp-response.js'
import { logLocalMcp, shortLogId } from '../utils/local-mcp-logger.js'

export function registerDiscoverDevices(server: McpServer): void {
  server.registerTool(
    'discover_devices',
    {
      title: 'Discover Phones On LAN',
      description:
        'Scan the local network for phones that have local MCP enabled and return their model, device key and ' +
        'RPC address. Use it to tell the user which phone to pick in AssistsX → MCP → 附近电脑. ' +
        'Pairing is initiated from the phone and requires no QR code.',
      inputSchema: {},
    },
    async () => {
      try {
        logLocalMcp('discover_devices_start', {})
        const phones = await discoverPhones()
        const paired = await listPairedDevices().catch(() => [])
        const pairedDeviceKeys = new Set(paired.filter((entry) => entry.device.deviceKey).map((entry) => sha256Hex(entry.device.deviceKey!)))
        const pairedFingerprints = new Set(paired.map((entry) => entry.device.certificateSha256.toLowerCase()))
        const devices = phones.map((phone) => ({
            host: phone.host,
            port: phone.rpcPort,
            model: phone.model,
            name: phone.name,
            deviceKey: phone.deviceKey ? phone.deviceKey.slice(0, 8) : null,
            certificate: phone.certSha256.slice(0, 12),
            paired: phone.deviceKey
              ? pairedDeviceKeys.has(sha256Hex(phone.deviceKey))
              : pairedFingerprints.has(phone.certSha256.toLowerCase()),
            appVersion: phone.appVersion,
          }))
        logLocalMcp('discover_devices_result', {
          count: devices.length,
          devices: devices.map((device) => ({
            host: device.host,
            port: device.port,
            model: device.model,
            deviceKey: shortLogId(device.deviceKey),
            paired: device.paired,
          })),
        })
        return okResult({ mode: 'local', devices })
      } catch (error) {
        logLocalMcp('discover_devices_fail', { error: error instanceof Error ? error.message : String(error) })
        return errResult(error)
      }
    },
  )
}
