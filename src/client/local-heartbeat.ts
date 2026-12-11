import { randomUUID } from 'node:crypto'
import { localHeartbeat, setLocalSocketClosedListener } from './local-rpc.js'
import { registerLocalCleanup } from './local-lifecycle.js'
import { logEvent } from '../utils/file-logger.js'
import { logLocalMcp } from '../utils/local-mcp-logger.js'

let retry: (() => void) | undefined
export function retryLocalHeartbeat(): void { retry?.() }

/** 最近一次心跳失败原因：供状态查询在「未连接」时说明原因，便于直接定位。 */
let lastError: string | undefined
export function getLocalHeartbeatError(): string | undefined { return lastError }

/** 连接正常时的心跳间隔；断开后先按 1 秒节奏重试（覆盖开关/重启这类短时中断），持续失败再逐步放慢到 10 秒。 */
const HEALTHY_DELAY_MS = 10_000
const RETRY_DELAY_MS = 1_000

/** 心跳独立于 MCP 请求，失败时继续重试。 */
export function startLocalHeartbeat(): void {
  const sessionId = randomUUID()
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: Promise<void> | undefined
  let lastFailure: string | undefined
  let retryRequested = false
  let failures = 0
  const tick = (): void => {
    pending = localHeartbeat(sessionId).then(() => {
      if (lastFailure) {
        logEvent('local_heartbeat_recovered', { pid: process.pid })
        logLocalMcp('heartbeat_all_recovered', { pid: process.pid })
      }
      lastFailure = undefined
      lastError = undefined
      failures = 0
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      if (message !== lastFailure) {
        logEvent('local_heartbeat_failed', { pid: process.pid, message })
        logLocalMcp('heartbeat_all_failed', { pid: process.pid, attempts: failures + 1, message })
      }
      lastFailure = message
      lastError = message
      failures++
    }).finally(() => {
      pending = undefined
      if (stopped) return
      const delay = retryRequested ? 0
        : failures ? Math.min(RETRY_DELAY_MS * Math.ceil(failures / 3), HEALTHY_DELAY_MS) : HEALTHY_DELAY_MS
      timer = setTimeout(tick, delay)
      retryRequested = false
    })
  }
  retry = () => { if (timer) clearTimeout(timer); timer = undefined; if (pending) retryRequested = true; else if (!stopped) tick() }
  setLocalSocketClosedListener(() => { if (!stopped) retry?.() })
  registerLocalCleanup(async () => {
    retry = undefined
    setLocalSocketClosedListener(undefined)
    stopped = true
    if (timer) clearTimeout(timer)
    await pending
    await localHeartbeat(sessionId, true).catch(() => undefined)
  })
  tick()
}
