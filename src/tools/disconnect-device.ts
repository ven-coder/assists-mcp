/**
 * disconnect_device — 云端模式下说明如何切换激活设备
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerDisconnectDevice(server: McpServer): void {
  server.registerTool(
    'disconnect_device',
    {
      title: 'Disconnect AssistsX device',
      description:
        'Cloud relay has no clear-active API. Returns a note that the active device ' +
        'on assists-server is unchanged until switched via connect_device or the admin console.',
      inputSchema: {
        clearSaved: z
          .boolean()
          .optional()
          .describe('Ignored in cloud relay mode (kept for tool-schema compatibility).'),
      },
    },
    async () => {
      try {
        return okResult({
          mode: 'cloud',
          state: 'disconnected',
          clearedSaved: false,
          message:
            'Cloud relay has no clear-active API. The active device on assists-server is unchanged. ' +
            'Call connect_device with another device to switch, or manage devices in the admin console.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
