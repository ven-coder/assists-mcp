/**
 * 端口选择：首选端口被占用时向后递增，实际端口写回 daemon.json 并随发现广播下发。
 */

import { PORT_ATTEMPTS } from './paths.js'

export type StartedServer<T> = { server: T; port: number }

/**
 * @param preferred 0 表示交给系统分配（测试 / 显式 --listen host:0 场景）。
 */
export async function startWithPortFallback<T>(
  preferred: number,
  start: (port: number) => Promise<StartedServer<T>>,
  attempts = PORT_ATTEMPTS,
): Promise<StartedServer<T>> {
  if (preferred === 0) return start(0)
  let lastError: unknown
  for (let index = 0; index < attempts; index++) {
    const port = preferred + index
    if (port > 65535) break
    try {
      return await start(port)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
      lastError = error
    }
  }
  const message = `Ports ${preferred}-${Math.min(preferred + attempts - 1, 65535)} are all in use`
  throw new Error(`${message}: ${lastError instanceof Error ? lastError.message : 'EADDRINUSE'}`)
}
