/**
 * 本地共享 MCP 传输（Streamable HTTP，无需 OAuth）。
 *
 * 多个 agent / 客户端连同一个 assists-mcp 进程，共享同一条已配对的手机连接和一份心跳；
 * 每次 initialize 一个独立 session（独立 McpServer + AuthStore），设备连接仍是模块级共享。
 */

import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import path from 'node:path'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import type { AuthStore } from '../auth/auth-store.js'
import { createMemoryAuthStore } from '../auth/auth-store.js'
import { createAssistsMcpServer } from '../create-mcp-server.js'
import { PACKAGE_VERSION } from '../config.js'
import { logEvent } from '../utils/file-logger.js'

/** 断开的客户端由 transport.onclose 清理；这里只兜底长期不活跃的 session。 */
const IDLE_SESSION_MS = 24 * 60 * 60 * 1_000
const SWEEP_INTERVAL_MS = 10 * 60 * 1_000

export type LocalHttpOptions = {
  host: string
  port: number
  /** 不配置时不校验（仅监听回环地址的默认用法）。 */
  token?: string
}

type SessionEntry = {
  server: McpServer
  transport: StreamableHTTPServerTransport
  authStore: AuthStore
  lastSeen: number
}

async function readRequestBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  if (!chunks.length) return undefined
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return undefined
  try { return JSON.parse(raw) as unknown } catch { return raw }
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  for (const [key, value] of Object.entries(extraHeaders ?? {})) res.setHeader(key, value)
  res.end(JSON.stringify(body))
}

function rpcError(res: ServerResponse, status: number, code: number, message: string): void {
  sendJson(res, status, { jsonrpc: '2.0', error: { code, message }, id: null })
}

function authorized(header: string | undefined, token: string | undefined): boolean {
  if (!token) return true
  if (!header?.startsWith('Bearer ')) return false
  const provided = Buffer.from(header.slice('Bearer '.length))
  const expected = Buffer.from(token)
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

/** 首次启动生成令牌并落到用户目录，之后重启复用，客户端配置不用改。 */
export async function loadOrCreateLocalToken(): Promise<string> {
  const directory = path.join(homedir(), '.config', 'assists-mcp')
  const file = path.join(directory, 'local-http-token')
  try {
    const existing = (await readFile(file, 'utf8')).trim()
    if (existing.length >= 32) return existing
  } catch { /* 尚未生成 */ }
  const token = randomBytes(32).toString('base64url')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(temp, token, { mode: 0o600, flag: 'wx' })
  await rename(temp, file)
  return token
}

export async function startLocalHttpTransport(options: LocalHttpOptions): Promise<{ url: string; port: number; close: () => Promise<void> }> {
  const sessions = new Map<string, SessionEntry>()

  async function createSession(sessionId: string): Promise<SessionEntry> {
    const authStore = createMemoryAuthStore()
    const entry: SessionEntry = {
      server: undefined as unknown as McpServer,
      transport: undefined as unknown as StreamableHTTPServerTransport,
      authStore,
      lastSeen: Date.now(),
    }
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => sessionId,
      onsessioninitialized: (id) => { sessions.set(id, entry) },
      onsessionclosed: (id) => { sessions.delete(id) },
    })
    entry.transport = transport
    transport.onclose = () => {
      const id = transport.sessionId
      if (id) sessions.delete(id)
    }
    const server = createAssistsMcpServer(authStore)
    entry.server = server
    await server.connect(transport)
    return entry
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const pathname = (req.url ?? '/').split('?')[0] ?? '/'
    if (pathname === '/health') {
      if (req.method !== 'GET') {
        res.statusCode = 405
        res.end('Method Not Allowed')
        return
      }
      if (!authorized(typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined, options.token)) {
        rpcError(res, 401, -32001, 'Unauthorized: missing or invalid bearer token.')
        return
      }
      const address = httpServer.address()
      sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        version: PACKAGE_VERSION,
        port: typeof address === 'object' && address ? address.port : options.port,
        uptimeMs: Math.round(process.uptime() * 1000),
      })
      return
    }
    if (pathname !== '/mcp' && pathname !== '/') {
      res.statusCode = 404
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.end('Not Found')
      return
    }
    if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
      res.statusCode = 405
      res.setHeader('Allow', 'GET, POST, DELETE')
      res.end('Method Not Allowed')
      return
    }
    if (!authorized(typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined, options.token)) {
      rpcError(res, 401, -32001, 'Unauthorized: missing or invalid bearer token.')
      return
    }

    const header = req.headers['mcp-session-id']
    const sessionId = typeof header === 'string' ? header : undefined
    const body = req.method === 'POST' ? await readRequestBody(req) : undefined

    let entry = sessionId ? sessions.get(sessionId) : undefined
    if (!entry) {
      if (req.method !== 'POST' || !isInitializeRequest(body)) {
        rpcError(res, sessionId ? 404 : 400, -32000,
          sessionId ? 'Session not found.' : 'Bad Request: initialize first or provide Mcp-Session-Id.')
        return
      }
      entry = await createSession(sessionId ?? randomUUID())
    }

    entry.lastSeen = Date.now()
    await entry.transport.handleRequest(req, res, body)
  }

  const httpServer = createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      logEvent('local_http_error', { message })
      if (!res.headersSent) rpcError(res, 500, -32603, message)
      else res.destroy()
    })
  })
  httpServer.on('clientError', (_error, socket) => socket.destroy())

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(options.port, options.host, () => resolve())
  })

  const address = httpServer.address()
  const port = typeof address === 'object' && address ? address.port : options.port
  const displayHost = options.host.includes(':') ? `[${options.host}]` : options.host
  const url = `http://${displayHost}:${port}/mcp`

  const sweeper = setInterval(() => {
    const now = Date.now()
    for (const entry of [...sessions.values()]) {
      if (now - entry.lastSeen <= IDLE_SESSION_MS) continue
      const id = entry.transport.sessionId
      if (id) sessions.delete(id)
      void entry.transport.close().catch(() => undefined)
    }
  }, SWEEP_INTERVAL_MS)
  sweeper.unref()

  logEvent('local_http_start', { host: options.host, port, auth: Boolean(options.token) })

  const close = async (): Promise<void> => {
    clearInterval(sweeper)
    for (const entry of [...sessions.values()]) {
      try { await entry.transport.close() } catch { /* 已关闭的 session 忽略 */ }
    }
    sessions.clear()
    httpServer.closeIdleConnections()
    httpServer.closeAllConnections()
    await new Promise<void>((resolve) => httpServer.close(() => resolve()))
  }

  return { url, port, close }
}
