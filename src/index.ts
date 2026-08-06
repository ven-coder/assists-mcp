#!/usr/bin/env node
/**
 * assists-mcp — AssistsX 云端中继 MCP Server（仅 Streamable HTTP）
 */

import './load-env.js'
import { getAssistsServerUrl } from './config.js'
import { startHttpTransport } from './transport/http-transport.js'

async function main(): Promise<void> {
  console.error(
    `assists-mcp — cloud relay via ${getAssistsServerUrl()}`,
  )
  await startHttpTransport()
}

main().catch((err) => {
  console.error('assists-mcp failed to start:', err)
  process.exit(1)
})
