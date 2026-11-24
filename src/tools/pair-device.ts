import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { beginPairing, pairingStatus } from '../client/local-pair-ui.js'
import { getLocalDeviceTransport } from '../config.js'
import { errResult, okResult } from '../utils/mcp-response.js'
import { selectAdbDevice } from '../client/adb-device.js'

export function registerPairDevice(server: McpServer): void {
  server.registerTool('pair_device', {
    title: 'Pair a local AssistsX device',
    description: 'Open a local pairing page and confirm on the phone. In auto mode, optionally select adb or lan; otherwise ADB is preferred. Pair both transports for automatic fallback.',
    inputSchema: { action: z.enum(['start', 'status']).default('start'), transport: z.enum(['adb', 'lan']).optional() },
  }, async ({ action, transport: requested }) => {
    try {
      if (action === 'status') return okResult(pairingStatus())
      const transport = getLocalDeviceTransport()
      if (!transport) throw new Error('Pairing is only available in local mode.')
      if (transport === 'auto') {
        if (requested) return okResult(await beginPairing(requested))
        let selected: 'adb' | 'lan' = 'adb'
        try { await selectAdbDevice(process.env.ASSISTS_MCP_ADB_SERIAL?.trim() || undefined) }
        catch (error) {
          if (error instanceof Error && /Multiple ADB devices/.test(error.message)) throw error
          selected = 'lan'
        }
        return okResult(await beginPairing(selected))
      }
      if (requested && requested !== transport) throw new Error('Pairing transport must match the configured device transport.')
      return okResult(await beginPairing(transport))
    } catch (error) { return errResult(error) }
  })
}
