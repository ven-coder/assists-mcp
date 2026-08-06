/**
 * 验证 MCP session 级鉴权隔离：
 * 1) 进程内：两个 MemoryAuthStore，A 写入后 B 仍为空
 * 2) 线上 HTTP（可选）：两个 Streamable HTTP session 均需 Bearer（无 token 应 401）
 *
 * 用法：
 *   npx tsx scripts/test-session-isolation.mts
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createAssistsMcpServer } from '../src/create-mcp-server.js'
import { createMemoryAuthStore } from '../src/auth/auth-store.js'

type AuthStatusPayload = {
  authenticated?: boolean
  hasStoredCredentials?: boolean
}

function parseJsonContent(result: {
  content?: Array<{ type: string; text?: string }>
}): AuthStatusPayload {
  const text = result.content?.find((c) => c.type === 'text')?.text
  if (!text) {
    throw new Error('auth_status returned no text content')
  }
  return JSON.parse(text) as AuthStatusPayload
}

async function callAuthStatus(client: Client): Promise<AuthStatusPayload> {
  const result = await client.callTool({ name: 'auth_status', arguments: {} })
  return parseJsonContent(result as { content?: Array<{ type: string; text?: string }> })
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(msg)
  }
}

async function connectInMemoryPair(store: ReturnType<typeof createMemoryAuthStore>) {
  const server = createAssistsMcpServer(store)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'session-isolation-test', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return { client, store, server }
}

async function testInProcessMemoryIsolation(): Promise<void> {
  console.log('\n=== 1) In-process MemoryAuthStore isolation ===')

  const pairA = await connectInMemoryPair(createMemoryAuthStore())
  const pairB = await connectInMemoryPair(createMemoryAuthStore())

  try {
    const beforeA = await callAuthStatus(pairA.client)
    const beforeB = await callAuthStatus(pairB.client)
    assert(beforeA.hasStoredCredentials === false, 'A should start without credentials')
    assert(beforeB.hasStoredCredentials === false, 'B should start without credentials')
    console.log('  OK both sessions start logged out')

    await pairA.store.save('fake-access-token-A', 'fake-refresh-token-A')
    assert(
      (await pairA.store.load())?.accessToken === 'fake-access-token-A',
      'A store should hold credentials',
    )
    assert((await pairB.store.load()) === null, 'B store must stay empty')
    console.log('  OK A has credentials; B still empty (no cross-talk)')

    await pairA.store.clear()
    assert((await pairA.store.load()) === null, 'A clear() should drop credentials')
    console.log('  OK A clear() only affects A')
  } finally {
    await pairA.client.close().catch(() => undefined)
    await pairB.client.close().catch(() => undefined)
  }
}

async function testLiveHttpUnauthorized(mcpUrl: string): Promise<void> {
  console.log(`\n=== 2) Live HTTP rejects unauthenticated initialize (${mcpUrl}) ===`)
  const res = await fetch(mcpUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'probe', version: '1' },
      },
    }),
  })
  assert(res.status === 401, `expected 401, got ${res.status}`)
  const www = res.headers.get('www-authenticate') || ''
  assert(
    www.toLowerCase().includes('resource_metadata'),
    `WWW-Authenticate missing resource_metadata: ${www}`,
  )
  console.log('  OK 401 + WWW-Authenticate resource_metadata')
}

async function main(): Promise<void> {
  const httpArgIdx = process.argv.indexOf('--http-url')
  const httpUrl =
    httpArgIdx >= 0
      ? process.argv[httpArgIdx + 1]
      : process.env.ASSISTS_MCP_HTTP_URL?.trim() ||
        'http://127.0.0.1:3100/mcp'

  let failed = false

  try {
    await testInProcessMemoryIsolation()
  } catch (err) {
    failed = true
    console.error('FAIL in-process memory:', err instanceof Error ? err.message : err)
  }

  try {
    const reachable =
      (await fetch(httpUrl, { method: 'GET' }).catch(() => null)) !== null ||
      (await fetch(httpUrl.replace(/\/mcp\/?$/, '/.well-known/oauth-protected-resource'), {
        method: 'GET',
      }).catch(() => null)) !== null

    if (!reachable) {
      console.log(`\n=== 2) Live HTTP skipped (cannot reach ${httpUrl}) ===`)
    } else {
      await testLiveHttpUnauthorized(httpUrl)
    }
  } catch (err) {
    failed = true
    console.error('FAIL live HTTP:', err instanceof Error ? err.message : err)
  }

  console.log(failed ? '\nRESULT: FAILED' : '\nRESULT: PASSED')
  process.exit(failed ? 1 : 0)
}

main()
