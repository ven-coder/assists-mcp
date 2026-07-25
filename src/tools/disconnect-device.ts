/**
 * disconnect_device — 断开 Companion（local）或清除本地云端绑定意图（cloud）
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { isCloudMode } from '../config.js'
import { connectionManager } from '../connection/connection-manager.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerDisconnectDevice(server: McpServer): void {
  server.registerTool(
    'disconnect_device',
    {
      title: 'Disconnect AssistsX device',
      description:
        'Local mode: disconnect the current LAN companion session. ' +
        'Cloud mode: no server API to clear active device — returns a note that relay still uses the active device on assists-server until changed via connect_device.',
      inputSchema: {
        clearSaved: z
          .boolean()
          .optional()
          .describe(
            'Local mode: if true, clear ~/.assists-mcp/last-device.json. Ignored in cloud mode.',
          ),
      },
    },
    async (args) => {
      try {
        if (isCloudMode()) {
          return okResult({
            mode: 'cloud',
            state: 'disconnected',
            clearedSaved: false,
            message:
              'Cloud mode has no clear-active API. The active device on assists-server is unchanged. ' +
              'Call connect_device with another device to switch, or manage devices in the admin console.',
          })
        }

        await connectionManager.disconnect({ clearStore: args.clearSaved === true })
        return okResult({
          mode: 'local',
          state: connectionManager.getState(),
          clearedSaved: args.clearSaved === true,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
