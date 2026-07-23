/**
 * 向手机 Companion 推送连接状态（WebSocket 客户端）
 */

import WebSocket from 'ws'
import {
  MCP_WS_PATH,
  normalizeBaseUrl,
  type ConnectionStatusPayload,
  type DeviceInfo,
} from './types.js'

export class StatusReporter {
  private ws: WebSocket | null = null
  private baseUrl: string | null = null
  private lastPayload: ConnectionStatusPayload | null = null
  private closedByUs = false

  async connect(device: DeviceInfo): Promise<void> {
    const nextBase = normalizeBaseUrl(device.baseUrl)
    // 已连同一地址则复用，避免先断后连触发手机 UI 闪烁
    if (
      this.ws?.readyState === WebSocket.OPEN &&
      this.baseUrl === nextBase
    ) {
      if (this.lastPayload) {
        this.send(this.lastPayload)
      }
      return
    }

    await this.disconnect()
    this.closedByUs = false
    this.baseUrl = nextBase
    const wsUrl = `${nextBase.replace(/^http/, 'ws')}${MCP_WS_PATH}`

    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(wsUrl)
      const timer = setTimeout(() => {
        socket.terminate()
        reject(new Error(`WebSocket connect timeout: ${wsUrl}`))
      }, 3000)

      socket.once('open', () => {
        clearTimeout(timer)
        this.ws = socket
        if (this.lastPayload) {
          this.send(this.lastPayload)
        }
        resolve()
      })

      socket.once('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })

      socket.on('close', () => {
        if (this.ws === socket) {
          this.ws = null
        }
      })
    })
  }

  send(payload: ConnectionStatusPayload): void {
    this.lastPayload = payload
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return
    }
    try {
      // 省略 null 字段，避免部分 JSON 解析器对 JsonNull.asString 抛错
      const body = JSON.stringify(payload, (_key, value) =>
        value === null || value === undefined ? undefined : value,
      )
      this.ws.send(body)
    } catch {
      // ignore send failures; reconnect path will retry
    }
  }

  async disconnect(options?: { settleMs?: number }): Promise<void> {
    this.closedByUs = true
    const socket = this.ws
    this.ws = null
    this.baseUrl = null
    if (!socket) return
    const settleMs = options?.settleMs ?? 0
    if (settleMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, settleMs))
    }
    await new Promise<void>((resolve) => {
      socket.once('close', () => resolve())
      try {
        socket.close()
      } catch {
        resolve()
      }
      setTimeout(resolve, 500)
    })
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  get currentBaseUrl(): string | null {
    return this.baseUrl
  }
}
