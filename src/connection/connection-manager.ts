/**
 * 连接状态机：自动重连、发现、状态推送
 */

import { discoverDevices } from './discovery/discover-devices.js'
import { fetchMcpInfo, isMcpDiscoverableOff } from './mcp-info.js'
import { loadLastDevice, saveLastDevice } from './device-store.js'
import { StatusReporter } from './status-reporter.js'
import {
  type ConnectionState,
  type ConnectionStatusPayload,
  type DeviceInfo,
  normalizeBaseUrl,
} from './types.js'

const HEALTH_INTERVAL_MS = 10_000
/** 连续探活失败达到该次数才进入重连，避免偶发超时导致 UI 闪烁 */
const HEALTH_FAIL_THRESHOLD = 3
/** 断线后重连间隔（毫秒），无限重试直到成功或主动 disconnect */
const RECONNECT_INTERVAL_MS = 1_000
/** 每 N 次直连失败后，再跑一轮发现以应对 IP 变化 */
const REDISCOVER_EVERY_ATTEMPTS = 5

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class ConnectionManager {
  private state: ConnectionState = 'disconnected'
  private current: DeviceInfo | null = null
  /** 重连目标（主动 disconnect 时清空） */
  private reconnectTarget: DeviceInfo | null = null
  private lastScan: DeviceInfo[] = []
  private message: string | null = null
  private readonly reporter = new StatusReporter()
  private healthTimer: ReturnType<typeof setInterval> | null = null
  private reconnecting = false
  /** 递增后中止进行中的无限重连循环 */
  private reconnectEpoch = 0
  private started = false
  private healthFailCount = 0

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    const last = await loadLastDevice()
    if (!last) {
      this.setState('disconnected')
      return
    }
    try {
      await this.connectDevice(last, { skipSave: true })
    } catch {
      // 启动自动连失败：进入每秒无限重连
      this.reconnectTarget = last
      this.current = last
      void this.tryReconnect()
    }
  }

  getState(): ConnectionState {
    return this.state
  }

  getCurrentDevice(): DeviceInfo | null {
    return this.current
  }

  getLastScan(): DeviceInfo[] {
    return this.lastScan
  }

  getStatus(): ConnectionStatusPayload & { devices?: DeviceInfo[] } {
    return {
      state: this.state,
      deviceId: this.current?.deviceId ?? this.reconnectTarget?.deviceId ?? null,
      deviceName: this.current?.deviceName ?? this.reconnectTarget?.deviceName ?? null,
      message: this.message,
      baseUrl: this.current?.baseUrl ?? this.reconnectTarget?.baseUrl ?? null,
      devices: this.state === 'discovered' || this.state === 'scanning' ? this.lastScan : undefined,
    }
  }

  /**
   * 查询前刷新：若仍标记为 connected，先探活；失败则切到 reconnecting 再返回，避免假「已连接」
   */
  async refreshStatus(): Promise<ConnectionStatusPayload & { devices?: DeviceInfo[] }> {
    if (this.state === 'connected' && this.current && !this.reconnecting) {
      try {
        await fetchMcpInfo(this.current.baseUrl)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        this.message = msg
        // 手机关 MCP（404）或探活失败：立刻进入重连，查询结果应为 reconnecting
        void this.tryReconnect()
      }
    }
    return this.getStatus()
  }

  /**
   * 供节点工具解析 baseUrl：当前已连接设备优先
   */
  resolveConnectedBaseUrl(): string | null {
    if (this.state === 'connected' && this.current?.baseUrl) {
      return normalizeBaseUrl(this.current.baseUrl)
    }
    return null
  }

  async scanDevices(options?: { forceHttpFallback?: boolean }): Promise<DeviceInfo[]> {
    this.abortReconnectLoop()
    this.setState('scanning')
    try {
      const devices = await discoverDevices({
        forceHttpFallback: options?.forceHttpFallback,
      })
      this.lastScan = devices
      if (devices.length === 0) {
        this.setState('disconnected', 'No devices found')
      } else {
        this.setState('discovered')
      }
      return devices
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.message = msg
      this.setState('failed', msg)
      throw err
    }
  }

  async connectDevice(
    target: DeviceInfo | { deviceId?: string; index?: number; deviceName?: string },
    options?: { skipSave?: boolean },
  ): Promise<DeviceInfo> {
    this.abortReconnectLoop()
    const device = await this.resolveTarget(target)
    this.setState('connecting')
    try {
      await fetchMcpInfo(device.baseUrl)
      await this.reporter.connect(device)
      this.current = device
      this.reconnectTarget = device
      this.message = null
      if (!options?.skipSave) {
        await saveLastDevice(device)
      }
      this.setState('connected')
      this.startHealthCheck()
      return device
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.message = msg
      this.reconnectTarget = device
      this.current = device
      this.setState('reconnecting', msg)
      void this.tryReconnect()
      throw err
    }
  }

  async disconnect(options?: { clearStore?: boolean }): Promise<void> {
    this.abortReconnectLoop()
    this.stopHealthCheck()
    // 必须先推送 disconnected，再关 WebSocket；否则手机收不到状态会一直显示「已连接」
    this.message = null
    this.setState('disconnected')
    await this.reporter.disconnect({ settleMs: 150 })
    this.current = null
    this.reconnectTarget = null
    if (options?.clearStore) {
      const { writeFile, mkdir } = await import('node:fs/promises')
      const { homedir } = await import('node:os')
      const { join } = await import('node:path')
      const dir = join(homedir(), '.assists-mcp')
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'last-device.json'), 'null', 'utf8')
    }
  }

  async handleRequestFailure(err: unknown): Promise<void> {
    if (this.state !== 'connected' || this.reconnecting) return
    const msg = err instanceof Error ? err.message : String(err)
    if (!/Failed to reach|fetch failed|ECONNREFUSED|ETIMEDOUT|HTTP 5|HTTP 404/i.test(msg)) {
      return
    }
    await this.tryReconnect()
  }

  private abortReconnectLoop(): void {
    this.reconnectEpoch += 1
    this.reconnecting = false
  }

  private async resolveTarget(
    target: DeviceInfo | { deviceId?: string; index?: number; deviceName?: string },
  ): Promise<DeviceInfo> {
    if ('baseUrl' in target && target.baseUrl && target.deviceId) {
      return target as DeviceInfo
    }

    const partial = target as {
      deviceId?: string
      index?: number
      deviceName?: string
    }

    if (typeof partial.index === 'number') {
      const device = this.lastScan[partial.index]
      if (!device) {
        throw new Error(`No device at index ${partial.index}. Run scan_devices first.`)
      }
      return device
    }

    if (partial.deviceId) {
      const fromScan = this.lastScan.find((d) => d.deviceId === partial.deviceId)
      if (fromScan) return fromScan
      if (this.current?.deviceId === partial.deviceId) return this.current
      if (this.reconnectTarget?.deviceId === partial.deviceId) {
        return this.reconnectTarget
      }
      const last = await loadLastDevice()
      if (last?.deviceId === partial.deviceId) return last
      throw new Error(`Device not found: ${partial.deviceId}`)
    }

    if (partial.deviceName) {
      const name = partial.deviceName.toLowerCase()
      const matched = this.lastScan.filter((d) =>
        d.deviceName.toLowerCase().includes(name),
      )
      if (matched.length === 1) return matched[0]
      if (matched.length === 0) {
        throw new Error(`No device matching name "${partial.deviceName}"`)
      }
      throw new Error(
        `Multiple devices match "${partial.deviceName}": ${matched
          .map((d) => d.deviceName)
          .join(', ')}`,
      )
    }

    throw new Error('Provide deviceId, deviceName, or index to connect')
  }

  private setState(
    state: ConnectionState,
    message?: string | null,
    options?: { push?: boolean },
  ): void {
    this.state = state
    if (message !== undefined) {
      this.message = message
    }
    const push = options?.push !== false
    if (!push) {
      return
    }
    const device = this.current ?? this.reconnectTarget
    const payload: ConnectionStatusPayload = {
      state,
      deviceId: device?.deviceId ?? null,
      deviceName: device?.deviceName ?? null,
      message: this.message,
      baseUrl: device?.baseUrl ?? null,
    }
    this.reporter.send(payload)
  }

  private startHealthCheck(): void {
    this.stopHealthCheck()
    this.healthFailCount = 0
    this.healthTimer = setInterval(() => {
      void this.healthTick()
    }, HEALTH_INTERVAL_MS)
  }

  private stopHealthCheck(): void {
    if (this.healthTimer) {
      clearInterval(this.healthTimer)
      this.healthTimer = null
    }
  }

  private async healthTick(): Promise<void> {
    if (!this.current || this.state !== 'connected' || this.reconnecting) return
    try {
      await fetchMcpInfo(this.current.baseUrl)
      this.healthFailCount = 0
      if (!this.reporter.connected) {
        // 仅补建状态通道，不切换 UI 到 reconnecting
        await this.reporter.connect(this.current)
        this.setState('connected')
      }
    } catch (err) {
      // 手机关闭 MCP 可发现：立刻标为重连中并持续重试（不等待连续失败阈值）
      if (isMcpDiscoverableOff(err)) {
        this.healthFailCount = 0
        await this.tryReconnect()
        return
      }
      this.healthFailCount += 1
      if (this.healthFailCount < HEALTH_FAIL_THRESHOLD) {
        return
      }
      this.healthFailCount = 0
      await this.tryReconnect()
    }
  }

  /**
   * 断线后每 1 秒无限重试，直到连上或主动 disconnect / 新的 connect/scan。
   * 查询状态一律为 reconnecting（不再在 WS 仍通时伪装成已连接）。
   */
  private async tryReconnect(): Promise<void> {
    if (this.reconnecting) return
    const seed: DeviceInfo | null = this.current ?? this.reconnectTarget
    if (!seed) return

    this.reconnecting = true
    this.reconnectTarget = seed
    this.stopHealthCheck()
    const epoch = this.reconnectEpoch
    // 一律对外宣布重连中，避免 get_connection_status / 手机 UI 仍显示「已连接」
    this.setState('reconnecting', this.message)

    let attempt = 0
    try {
      while (epoch === this.reconnectEpoch) {
        attempt += 1
        let target: DeviceInfo = seed
        const cached = this.reconnectTarget
        if (cached) {
          target = cached
        }

        if (attempt > 1 && attempt % REDISCOVER_EVERY_ATTEMPTS === 0) {
          try {
            const devices = await discoverDevices()
            if (epoch !== this.reconnectEpoch) return
            this.lastScan = devices
            const match = devices.find((d) => d.deviceId === seed.deviceId)
            if (match) {
              target = match
              this.reconnectTarget = match
            }
          } catch {
            // 发现失败则继续用上次地址重试
          }
        }

        try {
          await fetchMcpInfo(target.baseUrl)
          await this.reporter.connect(target)
          if (epoch !== this.reconnectEpoch) return
          this.current = target
          this.reconnectTarget = target
          this.message = null
          await saveLastDevice(target)
          this.setState('connected')
          this.startHealthCheck()
          return
        } catch (err) {
          if (epoch !== this.reconnectEpoch) return
          const msg = err instanceof Error ? err.message : String(err)
          this.setState('reconnecting', `Retry #${attempt}: ${msg}`)
          await sleep(RECONNECT_INTERVAL_MS)
        }
      }
    } finally {
      if (epoch === this.reconnectEpoch) {
        this.reconnecting = false
      }
    }
  }
}

/** 进程内单例 */
export const connectionManager = new ConnectionManager()
