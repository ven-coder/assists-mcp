/**
 * stdio ↔ daemon 代理：把客户端的原始 MCP 流转发到本地桥接端口。
 *
 * 不做能力转发，客户端看到的工具/资源就是 daemon 里的那一套；
 * 多个 Agent 各自持有一条 session，但共享同一个设备连接池。
 */

import { connect, type Socket } from 'node:net'
import type { DaemonRegistry, DaemonTransport } from './registry.js'
import { ensureDaemon } from './spawn.js'

function authFrame(token: string): string {
  return `${JSON.stringify({ auth: token })}\n`
}

export async function runStdioProxy(transport: DaemonTransport): Promise<void> {
  const daemon = await ensureDaemon(transport)
  await pipeToDaemon(daemon)
}

export async function pipeToDaemon(daemon: DaemonRegistry): Promise<void> {
  const socket: Socket = connect({ host: '127.0.0.1', port: daemon.bridgePort })
  socket.setNoDelay(true)
  socket.setEncoding('utf8')

  // 认证帧必须先于客户端的 initialize 到达 daemon。
  const authed = new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => { socket.off('connect', onConnect); reject(error) }
    const onConnect = (): void => {
      socket.off('error', onError)
      socket.write(authFrame(daemon.token), (error) => {
        if (error) reject(error)
        else resolve()
      })
    }
    socket.once('connect', onConnect)
    socket.once('error', onError)
  })
  await authed

  // 认证成功后进入纯字节转发：stdin → socket，socket → stdout。
  process.stdin.pipe(socket)
  socket.pipe(process.stdout)

  socket.on('error', () => { /* 交给 close 统一退出 */ })
  process.stdin.on('error', () => { /* 客户端已经断开 */ })
  process.stdout.on('error', () => { /* 管道已关闭 */ })
  process.stdin.once('end', () => socket.end())
  socket.once('close', () => {
    // 留一点时间把 daemon 的最后一条响应刷到 stdout，避免客户端看到截断的 JSON。
    setTimeout(() => process.exit(0), 30)
  })
}
