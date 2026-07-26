/**
 * HTTP MCP transport（Streamable HTTP，有状态 session，兼容 Cursor）
 */

import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { getAssistsMcpHttpPort } from '../config.js'
import { createMemoryAuthStore, type AuthStore } from '../auth/auth-store.js'
import { createAssistsMcpServer } from '../create-mcp-server.js'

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
): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

type SessionEntry = {
  transport: StreamableHTTPServerTransport
  authStore: AuthStore
}

/**
 * 以 Streamable HTTP 托管 MCP：initialize 建 session，后续请求带 mcp-session-id
 */
export async function startHttpTransport(): Promise<void> {
  const port = getAssistsMcpHttpPort()
  const sessions = new Map<string, SessionEntry>()

  const httpServer = createServer(async (req, res) => {
    const pathname = (req.url ?? '/').split('?')[0] ?? '/'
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

    try {
      const parsedBody =
        req.method === 'POST' ? await readRequestBody(req) : undefined
      const sessionHeader = req.headers['mcp-session-id']
      const sessionId =
        typeof sessionHeader === 'string' ? sessionHeader : undefined

      let entry: SessionEntry | undefined

      if (sessionId && sessions.has(sessionId)) {
        entry = sessions.get(sessionId)
      } else if (
        !sessionId &&
        req.method === 'POST' &&
        isInitializeRequest(parsedBody)
      ) {
        const authStore = createMemoryAuthStore()
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            sessions.set(id, { transport, authStore })
          },
        })
        transport.onclose = () => {
          const sid = transport.sessionId
          if (sid) {
            const closed = sessions.get(sid)
            if (closed) {
              void closed.authStore.clear()
              sessions.delete(sid)
            }
          }
        }
        const server = createAssistsMcpServer(authStore)
        await server.connect(transport)
        entry = { transport, authStore }
      } else {
        sendJson(res, 400, {
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Bad Request: No valid session ID provided',
          },
          id: null,
        })
        return
      }

      if (!entry) {
        sendJson(res, 500, {
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        })
        return
      }

      await entry.transport.handleRequest(req, res, parsedBody)
    } catch (err) {
      console.error('assists-mcp HTTP request error:', err)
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
    `assists-mcp HTTP transport listening on http://0.0.0.0:${port}/mcp`,
  )
}
