/**
 * get_connection_status — 当前云端激活设备状态
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getActiveCloudDevice } from '../cloud/cloud-devices.js'
import { errResult, okResult } from '../utils/mcp-response.js'
import { getLocalDeviceTransport, isLocalMode } from '../config.js'
import { getActualLocalTransport, localRpc } from '../client/local-rpc.js'
import { getLocalHeartbeatError } from '../client/local-heartbeat.js'

export function registerGetConnectionStatus(server: McpServer): void {
  server.registerTool(
    'get_connection_status',
    {
      title: 'Get AssistsX connection status',
      description: isLocalMode()
        ? 'Return the paired local device and connection status.'
        : 'Return the active assists-server device and online flag for MCP cloud relay.',
      inputSchema: {},
    },
    async () => {
      try {
        if (isLocalMode()) {
          const transport = getActualLocalTransport() || getLocalDeviceTransport()
          try {
            const activeDevice = await localRpc('get_mcp_info')
            return okResult({ mode: 'local', transport, state: 'connected', activeDevice })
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
