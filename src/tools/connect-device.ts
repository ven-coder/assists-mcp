/**
 * connect_device — 连接指定 Companion 设备
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { connectionManager } from '../connection/connection-manager.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerConnectDevice(server: McpServer): void {
  server.registerTool(
    'connect_device',
    {
      title: 'Connect AssistsX device',
      description:
        'Connect to an AssistsX companion device discovered by scan_devices (or last saved device). ' +
        'Provide deviceId, deviceName (substring), or index from the last scan. ' +
        'Saves the device for auto-reconnect on next MCP start.',
      inputSchema: {
        deviceId: z.string().optional().describe('Exact deviceId from scan_devices'),
        deviceName: z
          .string()
          .optional()
          .describe('Substring match on deviceName, e.g. "Galaxy S23"'),
        index: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe('Index from the last scan_devices result (0-based)'),
      },
    },
    async (args) => {
      try {
        if (
          args.deviceId == null &&
          args.deviceName == null &&
          args.index == null
        ) {
          throw new Error('Provide deviceId, deviceName, or index')
        }
        const device = await connectionManager.connectDevice({
          deviceId: args.deviceId,
          deviceName: args.deviceName,
          index: args.index,
        })
        return okResult({
          state: connectionManager.getState(),
          device: {
            deviceId: device.deviceId,
            deviceName: device.deviceName,
            host: device.host,
            port: device.port,
            baseUrl: device.baseUrl,
          },
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
