#!/usr/bin/env node
/**
 * assists-mcp — AssistsX 云端中继 MCP Server（仅 Streamable HTTP）
 */

import './load-env.js'
import { getAssistsServerUrl, setLocalMode, type LocalTransport } from './config.js'
import { startHttpTransport } from './transport/http-transport.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createAssistsMcpServer } from './create-mcp-server.js'
import { createMemoryAuthStore } from './auth/auth-store.js'
import { pairLocalDevice } from './client/local-pair.js'
import { logEvent } from './utils/file-logger.js'
import { startLocalHeartbeat } from './client/local-heartbeat.js'

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (args.length === 3 && args[0] === 'pair' && args[1] === '--device-transport' &&
      (args[2] === 'adb' || args[2] === 'lan')) {
    await pairLocalDevice(args[2])
    return
  }
  if (args.length) {
    if (args.length !== 4 || args[0] !== '--mode' || args[1] !== 'local' ||
        args[2] !== '--device-transport' || !['adb', 'lan', 'auto'].includes(args[3])) {
      throw new Error('Usage: assists-mcp [--mode local --device-transport adb|lan|auto]')
    }
    setLocalMode(true, args[3] as LocalTransport)
    console.error(`assists-mcp — local stdio (${args[3]})`)
    const server = createAssistsMcpServer(createMemoryAuthStore())
    await server.connect(new StdioServerTransport())
    startLocalHeartbeat()
    return
  }
  console.error(
    `assists-mcp — cloud relay via ${getAssistsServerUrl()}`,
  )
  logEvent('mcp_start', { serverUrl: getAssistsServerUrl() })
  await startHttpTransport()
}

main().catch((err) => {
  console.error('assists-mcp failed to start:', err)
  process.exit(1)
})
