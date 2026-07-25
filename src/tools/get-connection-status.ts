/**
 * get_connection_status — 当前云端激活设备状态
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getActiveCloudDevice } from '../cloud/cloud-devices.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerGetConnectionStatus(server: McpServer): void {
  server.registerTool(
    'get_connection_status',
    {
      title: 'Get AssistsX connection status',
      description:
        'Return the active assists-server device and online flag for MCP cloud relay.',
      inputSchema: {},
    },
    async () => {
      try {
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
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
