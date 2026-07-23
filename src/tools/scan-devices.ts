/**
 * scan_devices — 局域网发现 Companion 设备（mDNS 优先，HTTP 兜底）
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { connectionManager } from '../connection/connection-manager.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerScanDevices(server: McpServer): void {
  server.registerTool(
    'scan_devices',
    {
      title: 'Scan AssistsX devices',
      description:
        'Scan the LAN for AssistsX companion devices. Runs mDNS and multi-threaded HTTP subnet ' +
        'scan in parallel, waits for both to finish, then returns the merged device list. ' +
        'Use when the user asks to find/connect a phone. If multiple devices are returned, ' +
        'list them and ask the user which one to connect, then call connect_device.',
      inputSchema: {
        forceHttpFallback: z
          .boolean()
          .optional()
          .describe('If true, always run HTTP subnet scan even when mDNS finds devices.'),
      },
    },
    async (args) => {
      try {
        const devices = await connectionManager.scanDevices({
          forceHttpFallback: args.forceHttpFallback,
        })
        return okResult({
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
