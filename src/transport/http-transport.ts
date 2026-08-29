/**
 * HTTP MCP transport（Streamable HTTP + OAuth Resource Server）
 */

import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import {
  getAssistsMcpHttpPort,
  getMcpResourceUrl,
  getOAuthIssuerUrl,
} from '../config.js'
import { createMemoryAuthStore, type AuthStore } from '../auth/auth-store.js'
import { extractBearerToken, isUsableMcpAccessToken } from '../auth/bearer.js'
import { createAssistsMcpServer } from '../create-mcp-server.js'
import { logEvent } from '../utils/file-logger.js'
import { getTraceId } from '../utils/trace.js'

async function readRequestBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  if (!chunks.length) {
    return undefined
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) {
    return undefined
  }
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return raw
  }
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v)
    }
  }
  res.end(JSON.stringify(body))
}

function protectedResourceMetadata(): Record<string, unknown> {
  const resource = getMcpResourceUrl()
  const issuer = getOAuthIssuerUrl()
  return {
    resource,
    authorization_servers: [issuer],
    scopes_supported: ['mcp'],
    bearer_methods_supported: ['header'],
    resource_documentation: 'https://assists.cn',
  }
}

function wwwAuthenticateHeader(): string {
  const resource = getMcpResourceUrl()
  let metadataUrl: string
  try {
    const u = new URL(resource)
    metadataUrl = `${u.origin}/.well-known/oauth-protected-resource`
    if (u.pathname && u.pathname !== '/') {
      const path = u.pathname.replace(/\/+$/, '')
      metadataUrl = `${u.origin}/.well-known/oauth-protected-resource${path}`
    }
  } catch {
    metadataUrl = `${getOAuthIssuerUrl()}/.well-known/oauth-protected-resource`
  }
  return `Bearer resource_metadata="${metadataUrl}", scope="mcp"`
}

function sendUnauthorized(res: ServerResponse): void {
  sendJson(
    res,
    401,
    {
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Unauthorized. Complete MCP OAuth in the client (e.g. Cursor / Claude Code / Codex / OpenCode).',
      },
      id: null,
    },
    { 'WWW-Authenticate': wwwAuthenticateHeader() },
  )
}

function isProtectedResourcePath(pathname: string): boolean {
  return (
    pathname === '/.well-known/oauth-protected-resource' ||
    pathname.startsWith('/.well-known/oauth-protected-resource/')
  )
}

type SessionEntry = {
  transport: StreamableHTTPServerTransport
  authStore: AuthStore
}

async function createSessionEntry(
  sessions: Map<string, SessionEntry>,
  sessionId: string,
): Promise<SessionEntry> {
  const authStore = createMemoryAuthStore()
  const entry: SessionEntry = {
    transport: null as unknown as StreamableHTTPServerTransport,
    authStore,
  }

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => sessionId,
    onsessioninitialized: (id) => {
      sessions.set(id, entry)
    },
  })
  entry.transport = transport

  transport.onclose = () => {
    const sid = transport.sessionId
    if (sid) {
      sessions.delete(sid)
    }
  }

  const server = createAssistsMcpServer(authStore)
  await server.connect(transport)
  sessions.set(sessionId, entry)
  return entry
}

/**
 * 以 Streamable HTTP 托管 MCP：OAuth Bearer 必需
 */
export async function startHttpTransport(): Promise<void> {
  const port = getAssistsMcpHttpPort()
  const sessions = new Map<string, SessionEntry>()

  const httpServer = createServer(async (req, res) => {
    const pathname = (req.url ?? '/').split('?')[0] ?? '/'

    if (req.method === 'GET' && isProtectedResourcePath(pathname)) {
      sendJson(res, 200, protectedResourceMetadata())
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

    const startedAt = Date.now()

    try {
      const parsedBody =
        req.method === 'POST' ? await readRequestBody(req) : undefined
      const sessionHeader = req.headers['mcp-session-id']
      const sessionId =
        typeof sessionHeader === 'string' ? sessionHeader : undefined

      const bearer = extractBearerToken(req)
      if (!bearer || !isUsableMcpAccessToken(bearer)) {
        sendUnauthorized(res)
        logEvent('http_request', {
          traceId: getTraceId(),
          method: req.method,
          path: pathname,
          sessionId: sessionId ?? null,
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
        })
        return
      }

      let entry: SessionEntry | undefined

      if (sessionId && sessions.has(sessionId)) {
        entry = sessions.get(sessionId)
      } else if (req.method === 'POST' && isInitializeRequest(parsedBody)) {
        const nextSessionId =
          (sessionId as `${string}-${string}-${string}-${string}-${string}` | undefined) ??
          randomUUID()
        entry = await createSessionEntry(sessions, nextSessionId)
      } else {
        sendJson(res, 400, {
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Bad Request: No valid session ID provided',
          },
          id: null,
        })
        logEvent('http_request', {
          traceId: getTraceId(),
          method: req.method,
          path: pathname,
          sessionId: sessionId ?? null,
          status: 400,
          durationMs: Date.now() - startedAt,
        })
        return
      }

      if (!entry) {
        sendJson(res, 500, {
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        })
        logEvent('http_request', {
          traceId: getTraceId(),
          method: req.method,
          path: pathname,
          sessionId: sessionId ?? null,
          status: 500,
          durationMs: Date.now() - startedAt,
        })
        return
      }

      // 每请求用客户端当前 Bearer 更新 session 凭证（无 refresh；由客户端刷新）
      await entry.authStore.save(bearer, '')

      await entry.transport.handleRequest(req, res, parsedBody)
      logEvent('http_request', {
        traceId: getTraceId(),
        method: req.method,
        path: pathname,
        sessionId: sessionId ?? null,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      })
    } catch (err) {
      console.error('assists-mcp HTTP request error:', err)
      logEvent('http_request_error', {
        traceId: getTraceId(),
        method: req.method,
        path: pathname,
        error: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
        durationMs: startedAt ? Date.now() - startedAt : undefined,
      })
      if (!res.headersSent) {
        sendJson(res, 500, {
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : String(err),
          },
          id: null,
        })
      }
    }
  })

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(port, '0.0.0.0', () => resolve())
  })

  console.error(
    `assists-mcp HTTP+OAuth RS listening on http://0.0.0.0:${port}/mcp`,
  )
  console.error(`  resource=${getMcpResourceUrl()}`)
  console.error(`  authorization_servers=${getOAuthIssuerUrl()}`)
}
