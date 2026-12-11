/**
 * MCP tool: forget_device — 删除本机某台手机的配对记录（adb + lan）。
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { forgetDevice } from '../client/local-devices.js'
import { errResult, okResult } from '../utils/mcp-response.js'

export function registerForgetDevice(server: McpServer): void {
  server.registerTool(
    'forget_device',
    {
      title: 'Forget A Paired Device',
      description:
        'Remove local pairing records (both ADB and LAN) for one phone. Pass the ADB serial, device key, ' +
        'model or device ID from list_devices.',
      inputSchema: { device: z.string().min(1).describe('ADB serial, device key, model or paired device ID') },
    },
    async ({ device }) => {
      try {
        const removed = await forgetDevice(device)
        return okResult({ ok: true, removed })
      } catch (error) {
        return errResult(error)
      }
    },
  )
}
