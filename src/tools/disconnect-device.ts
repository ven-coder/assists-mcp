/**
 * disconnect_device — 断开当前 Companion 连接
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { connectionManager } from '../connection/connection-manager.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerDisconnectDevice(server: McpServer): void {
  server.registerTool(
    'disconnect_device',
    {
      title: 'Disconnect AssistsX device',
      description:
        'Disconnect the current AssistsX companion session. ' +
        'By default keeps the last device for next auto-reconnect; set clearSaved=true to forget it.',
      inputSchema: {
        clearSaved: z
          .boolean()
          .optional()
          .describe('If true, clear ~/.assists-mcp/last-device.json'),
      },
    },
    async (args) => {
      try {
        await connectionManager.disconnect({ clearStore: args.clearSaved === true })
        return okResult({
          state: connectionManager.getState(),
          clearedSaved: args.clearSaved === true,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
