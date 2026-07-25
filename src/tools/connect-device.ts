/**
 * connect_device — 激活云端设备供 MCP 中继
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  activateCloudDevice,
  resolveCloudDeviceRef,
} from '../cloud/cloud-devices.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerConnectDevice(server: McpServer): void {
  server.registerTool(
    'connect_device',
    {
      title: 'Connect AssistsX device',
      description:
        'Activate a registered online device on assists-server for MCP cloud relay. ' +
        'Provide deviceId (numeric id or device_uid), deviceName, or index from scan_devices.',
      inputSchema: {
        deviceId: z
          .string()
          .optional()
          .describe('Numeric id or device_uid from scan_devices.'),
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
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
