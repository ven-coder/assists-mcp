/**
 * get_connection_status — 当前云端激活设备状态
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getActiveCloudDevice } from '../cloud/cloud-devices.js'
import { errResult, okResult } from '../utils/mcp-response.js'
import { getLocalDeviceTransport, isLocalMode } from '../config.js'
import { getActualLocalTransport, localRpc } from '../client/local-rpc.js'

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
          const activeDevice = await localRpc('get_mcp_info')
          return okResult({ mode: 'local', transport: getActualLocalTransport() || getLocalDeviceTransport(), state: 'connected', activeDevice })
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
