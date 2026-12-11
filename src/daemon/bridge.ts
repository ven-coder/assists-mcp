/**
 * stdio 代理桥：把原始 MCP 流（换行分隔 JSON-RPC）通过本地回环 TCP 转发给 daemon。
 *
 * 不做能力转发、不重新实现协议，daemon 直接为每条连接创建一个独立的 McpServer session，
 * 设备连接池仍然是模块级共享的，因此多个 Agent 天然复用同一条手机连接。
 */

import { timingSafeEqual } from 'node:crypto'
import { createServer, type Server, type Socket } from 'node:net'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { createAssistsMcpServer } from '../create-mcp-server.js'
import { createMemoryAuthStore } from '../auth/auth-store.js'
import { logEvent } from '../utils/file-logger.js'

const MAX_FRAME_BYTES = 32 * 1024 * 1024

class SocketTransport implements Transport {
  onclose?: () => void
  onerror?: (error: Error) => void
  sessionId?: string

  private buffer = ''
  private closed = false
  private authed = false
  private handler?: (message: JSONRPCMessage) => void
  /** initialize 可能和认证帧同批到达，在 onmessage 挂上之前先缓存。 */
  private queue: JSONRPCMessage[] = []
  /** 客户端连上后立即发认证帧，这里等它到达再放行 initialize。 */
  private readonly ready: Promise<void>
  private markReady!: () => void
  private failReady!: (error: Error) => void

  constructor(private readonly socket: Socket, private readonly token: string) {
    this.ready = new Promise<void>((resolve, reject) => {
      this.markReady = resolve
      this.failReady = reject
    })
    // 认证失败时不 await 的拒绝不能变成 unhandledRejection。
    void this.ready.catch(() => undefined)
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => this.consume(chunk))
    socket.on('close', () => {
      this.closed = true
      if (!this.authed) this.failReady(new Error('Bridge client closed before authentication'))
      this.onclose?.()
    })
    socket.on('error', (error) => {
      this.closed = true
      if (!this.authed) this.failReady(error)
      this.onerror?.(error)
    })
  }

  get onmessage(): ((message: JSONRPCMessage) => void) | undefined {
    return this.handler
  }

  set onmessage(value: ((message: JSONRPCMessage) => void) | undefined) {
    this.handler = value
    if (value) {
      const queued = this.queue
      this.queue = []
      for (const message of queued) value(message)
    }
  }

  private consume(chunk: string): void {
    this.buffer += chunk
    if (this.buffer.length > MAX_FRAME_BYTES) {
      this.onerror?.(new Error('Bridge frame exceeds size limit'))
      void this.close()
      return
    }
    let index: number
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (!line) continue
      let message: unknown
      try { message = JSON.parse(line) } catch {
        this.onerror?.(new Error('Invalid JSON-RPC frame'))
        continue
      }
      if (!this.authed) {
        const supplied = (message as { auth?: unknown }).auth
        if (typeof supplied !== 'string' || !this.tokenMatches(supplied)) {
          this.failReady(new Error('Unauthorized bridge client'))
          this.onerror?.(new Error('Unauthorized bridge client'))
          void this.close()
          return
        }
        this.authed = true
        this.markReady()
        continue
      }
      const parsed = message as JSONRPCMessage
      if (this.handler) this.handler(parsed)
      else this.queue.push(parsed)
    }
  }

  private tokenMatches(supplied: string): boolean {
    const expected = Buffer.from(this.token)
    const provided = Buffer.from(supplied)
    return provided.length === expected.length && timingSafeEqual(provided, expected)
  }

  async start(): Promise<void> {
    await this.ready
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (this.closed) return
    this.socket.write(`${JSON.stringify(message)}\n`)
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.socket.end()
  }
}

export async function startStdioBridge(options: {
  host: string
  port: number
  token: string
}): Promise<{ port: number; close: () => Promise<void> }> {
  const sockets = new Set<Socket>()
  const server: Server = createServer((socket) => {
    sockets.add(socket)
    socket.setNoDelay(true)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => sockets.delete(socket))

    const transport = new SocketTransport(socket, options.token)
    const server = createAssistsMcpServer(createMemoryAuthStore())
    transport.onerror = (error) => logEvent('bridge_error', { message: error.message })
    // 认证消息之后 SDK 才会收到 initialize；认证失败时 connect 会抛错并关闭连接。
    void Promise.resolve()
      .then(() => server.connect(transport))
      .catch((error: unknown) => {
        logEvent('bridge_connect_failed', { message: error instanceof Error ? error.message : String(error) })
        void transport.close()
      })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, options.host, () => resolve())
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : options.port
  logEvent('stdio_bridge_start', { host: options.host, port })

  return {
    port,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      sockets.clear()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
