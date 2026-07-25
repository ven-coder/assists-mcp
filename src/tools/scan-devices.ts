/**
 * scan_devices — 云端设备列表
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { listCloudDevices } from '../cloud/cloud-devices.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerScanDevices(server: McpServer): void {
  server.registerTool(
    'scan_devices',
    {
      title: 'Scan AssistsX devices',
      description:
        'List devices registered on assists-server for MCP cloud relay ' +
        '(onlineOnly defaults to true). Use when the user asks to find/connect a phone. ' +
        'If multiple devices are returned, list them and ask which one to connect, ' +
        'then call connect_device.',
      inputSchema: {
        onlineOnly: z
          .boolean()
          .optional()
          .describe('If true (default), return only online devices.'),
      },
    },
    async (args) => {
      try {
        const onlineOnly = args.onlineOnly !== false
        const devices = await listCloudDevices({ onlineOnly })
        return okResult({
          mode: 'cloud',
          state: devices.length ? 'discovered' : 'disconnected',
          count: devices.length,
          onlineOnly,
          devices,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
