/**
 * MCP tool: list_devices — 列出本机已配对的手机，供 device 参数选择
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  listPairedDevices,
  resolveDeviceId,
  shortDeviceId,
  summarizePairedDevices,
} from '../client/local-devices.js'
import { getLocalTransportFor, isLocalDeviceConnected } from '../client/local-rpc.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerListDevices(server: McpServer): void {
  server.registerTool(
    'list_devices',
    {
      title: 'List Paired Local Devices',
      description:
        'List phones paired with this MCP server (local mode). Each entry shows the device ID, model/name, ' +
        'ADB serial (when paired over ADB), device key, pair transports, LAN address, and whether the device ' +
        'currently has a live connection. Pass the serial, device key, model or device ID as the `device` ' +
        'argument of any device tool to target one phone; omit it to use the default device. ' +
        'Several phones can be connected at the same time.',
      inputSchema: {},
    },
    async () => {
      try {
        const entries = await listPairedDevices()
        if (!entries.length) {
          return okResult({ mode: 'local', selectedDeviceId: null, devices: [] })
        }
        const selectedId = await resolveDeviceId(undefined).catch(() => undefined)
        const fullIdByShort = new Map(entries.map((entry) => [shortDeviceId(entry.id), entry.id]))
        const devices = summarizePairedDevices(entries).map((summary) => {
          const fullId = fullIdByShort.get(summary.id)!
          return {
            ...summary,
            selected: fullId === selectedId,
            connected: isLocalDeviceConnected(fullId),
            activeTransport: getLocalTransportFor(fullId) ?? null,
          }
        })
        return okResult({
          mode: 'local',
          selectedDeviceId: selectedId ? shortDeviceId(selectedId) : null,
          devices,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
