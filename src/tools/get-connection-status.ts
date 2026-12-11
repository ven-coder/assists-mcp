/**
 * get_connection_status — 当前云端激活设备状态
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getActiveCloudDevice } from '../cloud/cloud-devices.js'
import { deviceSchema, errResult, okResult } from '../utils/mcp-response.js'
import { getLocalDeviceTransport, isLocalMode } from '../config.js'
import { localDeviceInfo } from '../client/local-rpc.js'
import { getLocalHeartbeatError } from '../client/local-heartbeat.js'
import { listPairedDevices, shortDeviceId } from '../client/local-devices.js'

export function registerGetConnectionStatus(server: McpServer): void {
  server.registerTool(
    'get_connection_status',
    {
      title: 'Get AssistsX connection status',
      description: isLocalMode()
        ? 'Return the paired local device and connection status. Pass device (ADB serial or device ID) to inspect a specific phone; omit to use the default device.'
        : 'Return the active assists-server device and online flag for MCP cloud relay.',
      inputSchema: { device: deviceSchema },
    },
    async ({ device }: { device?: string }) => {
      try {
        if (isLocalMode()) {
          try {
            const { id, transport, info } = await localDeviceInfo(device)
            const pairedDeviceCount = new Set((await listPairedDevices()).map((entry) => entry.id)).size
            return okResult({
              mode: 'local',
              transport: transport || getLocalDeviceTransport(),
              state: 'connected',
              deviceId: shortDeviceId(id),
              pairedDeviceCount,
              activeDevice: info,
            })
          } catch (error) {
            // 连接失败时一并带出心跳的最近原因：只显示「未连接」无法判断是
            // 多设备歧义、手机换网还是配对被撤销。
            const reason = error instanceof Error ? error.message : String(error)
            const heartbeat = getLocalHeartbeatError()
            const detail = heartbeat && heartbeat !== reason ? `${reason}（心跳：${heartbeat}）` : reason
            return errResult(new Error(detail))
          }
        }
        const active = await getActiveCloudDevice()
        if (!active) {
          return okResult({
            mode: 'cloud',
            state: 'disconnected',
            activeDevice: null,
            message: 'No active cloud device.',
          })
        }
        return okResult({
          mode: 'cloud',
          state: active.online ? 'connected' : 'failed',
          activeDevice: active,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
