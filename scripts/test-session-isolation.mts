/**
 * 验证 MCP session 级鉴权隔离：
 * 1) 进程内：两个 MemoryAuthStore + InMemoryTransport，A 写入凭证后 B 仍为空
 * 2) 线上 HTTP：两个 Streamable HTTP session 各自独立，初始均未登录
 *
 * 用法（需已启动 HTTP MCP 时才会跑第 2 段）：
 *   npx tsx scripts/test-session-isolation.mts
 *   npx tsx scripts/test-session-isolation.mts --http-url http://127.0.0.1:3100/mcp
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createAssistsMcpServer } from '../src/create-mcp-server.js'
import { createMemoryAuthStore } from '../src/auth/auth-store.js'

type AuthStatusPayload = {
  authenticated?: boolean
  hasStoredCredentials?: boolean
  subscriptionActive?: boolean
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

/** 进程内：模拟两个 HTTP session 的 MemoryAuthStore 隔离 */
async function testInProcessIsolation(): Promise<void> {
  console.log('\n=== 1) In-process MemoryAuthStore isolation ===')

  const pairA = await connectInMemoryPair(createMemoryAuthStore())
  const pairB = await connectInMemoryPair(createMemoryAuthStore())

  try {
    const beforeA = await callAuthStatus(pairA.client)
    const beforeB = await callAuthStatus(pairB.client)
    assert(beforeA.hasStoredCredentials === false, 'A should start without credentials')
    assert(beforeB.hasStoredCredentials === false, 'B should start without credentials')
    console.log('  OK both sessions start logged out')

    // 只给 A 写入凭证（模拟 A 完成 auth_login）
    await pairA.store.save('fake-access-token-A', 'fake-refresh-token-A')

    const afterA = await callAuthStatus(pairA.client)
    const afterB = await callAuthStatus(pairB.client)

    assert(
      afterA.hasStoredCredentials === true,
      `A should see credentials, got: ${JSON.stringify(afterA)}`,
    )
    assert(
      afterB.hasStoredCredentials === false,
      `B must NOT see A's credentials, got: ${JSON.stringify(afterB)}`,
    )
    console.log('  OK A has credentials; B still empty (no cross-talk)')

    await pairA.store.clear()
    const clearedA = await callAuthStatus(pairA.client)
    assert(clearedA.hasStoredCredentials === false, 'A clear() should drop credentials')
    console.log('  OK A clear() only affects A')
  } finally {
    await pairA.client.close().catch(() => undefined)
    await pairB.client.close().catch(() => undefined)
  }
}

/** 对正在监听的 HTTP MCP：建两个真实 session，确认初始隔离 */
async function testLiveHttpSessions(mcpUrl: string): Promise<void> {
  console.log(`\n=== 2) Live HTTP dual session (${mcpUrl}) ===`)

  const transportA = new StreamableHTTPClientTransport(new URL(mcpUrl))
  const transportB = new StreamableHTTPClientTransport(new URL(mcpUrl))
  const clientA = new Client({ name: 'http-test-a', version: '1.0.0' })
  const clientB = new Client({ name: 'http-test-b', version: '1.0.0' })

  try {
    await clientA.connect(transportA)
    await clientB.connect(transportB)

    const sidA = transportA.sessionId
    const sidB = transportB.sessionId
    assert(sidA, 'session A should have mcp-session-id')
    assert(sidB, 'session B should have mcp-session-id')
    assert(sidA !== sidB, `session ids must differ: A=${sidA} B=${sidB}`)
    console.log(`  OK distinct sessions: A=${sidA.slice(0, 8)}… B=${sidB.slice(0, 8)}…`)

    const statusA = await callAuthStatus(clientA)
    const statusB = await callAuthStatus(clientB)
    assert(statusA.hasStoredCredentials === false, 'live A should be logged out')
    assert(statusB.hasStoredCredentials === false, 'live B should be logged out')
    assert(statusA.authenticated === false, 'live A authenticated should be false')
    assert(statusB.authenticated === false, 'live B authenticated should be false')
    console.log('  OK both live sessions report logged out')

    await transportA.terminateSession().catch(() => undefined)
    const statusBAfter = await callAuthStatus(clientB)
    assert(
      statusBAfter.hasStoredCredentials === false,
      'B should still work after A session terminated',
    )
    console.log('  OK terminating A does not break B')
  } finally {
    await transportA.terminateSession().catch(() => undefined)
    await transportB.terminateSession().catch(() => undefined)
    await clientA.close().catch(() => undefined)
    await clientB.close().catch(() => undefined)
  }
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
    await testInProcessIsolation()
  } catch (err) {
    failed = true
    console.error('FAIL in-process:', err instanceof Error ? err.message : err)
  }

  try {
    const probe = await fetch(httpUrl.replace(/\/mcp\/?$/, '/'), {
      method: 'GET',
    }).catch(() => null)
    // / 与 /mcp 均可能 400；能连上即继续
    const reachable =
      probe !== null ||
      (await fetch(httpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: '{}',
      }).catch(() => null)) !== null

    if (!reachable) {
      console.log(`\n=== 2) Live HTTP skipped (cannot reach ${httpUrl}) ===`)
    } else {
      await testLiveHttpSessions(httpUrl)
    }
  } catch (err) {
    failed = true
    console.error('FAIL live HTTP:', err instanceof Error ? err.message : err)
  }

  console.log(failed ? '\nRESULT: FAILED' : '\nRESULT: PASSED')
  process.exit(failed ? 1 : 0)
}

main()
