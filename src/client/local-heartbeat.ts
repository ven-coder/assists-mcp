import { randomUUID } from 'node:crypto'
import { localHeartbeat } from './local-rpc.js'
import { registerLocalCleanup } from './local-lifecycle.js'
import { logEvent } from '../utils/file-logger.js'

/** 心跳独立于 MCP 请求，失败时继续重试。 */
export function startLocalHeartbeat(): void {
  const sessionId = randomUUID()
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: Promise<void> | undefined
  let lastFailure: string | undefined
  const tick = (): void => {
    pending = localHeartbeat(sessionId).then(() => {
      if (lastFailure) logEvent('local_heartbeat_recovered', { pid: process.pid })
      lastFailure = undefined
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      if (message !== lastFailure) logEvent('local_heartbeat_failed', { pid: process.pid, message })
      lastFailure = message
    }).finally(() => {
      pending = undefined
      if (!stopped) timer = setTimeout(tick, 10_000)
    })
  }
  registerLocalCleanup(async () => {
    stopped = true
    if (timer) clearTimeout(timer)
    await pending
    await localHeartbeat(sessionId, true).catch(() => undefined)
  })
  tick()
}
