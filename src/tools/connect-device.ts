/**
 * connect_device — 连接 Companion（local）或激活云端设备（cloud）
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { isCloudMode } from '../config.js'
import {
  activateCloudDevice,
  resolveCloudDeviceRef,
} from '../cloud/cloud-devices.js'
import { connectionManager } from '../connection/connection-manager.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerConnectDevice(server: McpServer): void {
  server.registerTool(
    'connect_device',
    {
      title: 'Connect AssistsX device',
      description:
        'Local mode: connect to a LAN companion from scan_devices and save for auto-reconnect. ' +
        'Cloud mode: activate a registered online device on assists-server for MCP relay. ' +
        'Provide deviceId (cloud: numeric id or device_uid), deviceName, or index from scan_devices.',
      inputSchema: {
        deviceId: z
          .string()
          .optional()
          .describe('Local: exact deviceId from scan_devices. Cloud: numeric id or device_uid.'),
        deviceName: z
          .string()
          .optional()
          .describe('Substring match on deviceName / displayName'),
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

        if (isCloudMode()) {
          const id = await resolveCloudDeviceRef({
            deviceId: args.deviceId,
            deviceName: args.deviceName,
            index: args.index,
          })
          const device = await activateCloudDevice(id)
          return okResult({
            mode: 'cloud',
            state: device.online ? 'connected' : 'failed',
            device,
            message: device.online
              ? 'Cloud device activated for MCP relay.'
              : 'Device activated but currently offline. Open AssistsX on the phone and retry.',
          })
        }

        const device = await connectionManager.connectDevice({
          deviceId: args.deviceId,
          deviceName: args.deviceName,
          index: args.index,
        })
        return okResult({
          mode: 'local',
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
