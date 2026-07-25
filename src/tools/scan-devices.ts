/**
 * scan_devices — 局域网发现（local）或云端设备列表（cloud）
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { isCloudMode } from '../config.js'
import { listCloudDevices } from '../cloud/cloud-devices.js'
import { connectionManager } from '../connection/connection-manager.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerScanDevices(server: McpServer): void {
  server.registerTool(
    'scan_devices',
    {
      title: 'Scan AssistsX devices',
      description:
        'Local mode: scan the LAN for AssistsX companion devices (mDNS + HTTP subnet scan). ' +
        'Cloud mode: list devices registered on assists-server (onlineOnly defaults to true). ' +
        'Use when the user asks to find/connect a phone. If multiple devices are returned, ' +
        'list them and ask the user which one to connect, then call connect_device.',
      inputSchema: {
        forceHttpFallback: z
          .boolean()
          .optional()
          .describe(
            'Local mode only: always run HTTP subnet scan even when mDNS finds devices.',
          ),
        onlineOnly: z
          .boolean()
          .optional()
          .describe(
            'Cloud mode only: if true (default), return only online devices.',
          ),
      },
    },
    async (args) => {
      try {
        if (isCloudMode()) {
          const onlineOnly = args.onlineOnly !== false
          const devices = await listCloudDevices({ onlineOnly })
          return okResult({
            mode: 'cloud',
            state: devices.length ? 'discovered' : 'disconnected',
            count: devices.length,
            onlineOnly,
            devices,
          })
        }

        const devices = await connectionManager.scanDevices({
          forceHttpFallback: args.forceHttpFallback,
        })
        return okResult({
          mode: 'local',
          state: connectionManager.getState(),
          count: devices.length,
          devices: devices.map((d, index) => ({
            index,
            deviceId: d.deviceId,
            deviceName: d.deviceName,
            host: d.host,
            port: d.port,
            baseUrl: d.baseUrl,
            discoverySource: d.discoverySource,
          })),
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
