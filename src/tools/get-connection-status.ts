/**
 * get_connection_status — 当前 MCP ↔ 设备连接状态
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { isCloudMode } from '../config.js'
import { getActiveCloudDevice } from '../cloud/cloud-devices.js'
import { connectionManager } from '../connection/connection-manager.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerGetConnectionStatus(server: McpServer): void {
  server.registerTool(
    'get_connection_status',
    {
      title: 'Get AssistsX connection status',
      description:
        'Local mode: LAN companion connection state (disconnected / scanning / connected / reconnecting / ...). ' +
        'Cloud mode: active assists-server device and online flag for MCP relay.',
      inputSchema: {},
    },
    async () => {
      try {
        if (isCloudMode()) {
          const active = await getActiveCloudDevice()
          if (!active) {
            return okResult({
              mode: 'cloud',
              state: 'disconnected',
              activeDevice: null,
              message: 'No active cloud device. Run scan_devices then connect_device.',
            })
          }
          return okResult({
            mode: 'cloud',
            state: active.online ? 'connected' : 'failed',
            activeDevice: active,
          })
        }

        return okResult({
          mode: 'local',
          ...(await connectionManager.refreshStatus()),
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
