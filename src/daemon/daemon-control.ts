/**
 * daemon 进程生命周期辅助：停止旧 daemon、判断无响应进程是否仍是我们自己的 daemon。
 *
 * 升级与 `daemon stop` 共用，避免直接对未知 pid 发信号。
 */

import { execFileSync } from 'node:child_process'
import { clearInstanceLock, isProcessAlive } from './instance-lock.js'
import { clearRegistry, probeDaemon, type DaemonRegistry } from './registry.js'

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 通过进程命令行确认目标 pid 确实是 assists-mcp 进程，降低 pid 被复用的误杀风险。 */
export function isAssistsMcpProcess(pid: number): boolean {
  if (!isProcessAlive(pid)) return false
  if (process.platform === 'win32') return false
  try {
    const command = execFileSync('ps', ['-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      timeout: 1_500,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return /\bassists-mcp\b|\bindex\.(?:js|ts)\s+serve\b/.test(command)
  } catch {
    return false
  }
}

/**
 * 停止指定 daemon 并清理它留下的 registry / lock。
 *
 * 只有在健康检查确认 pid 匹配，或命令行确认是 assists-mcp 进程时才发送信号；
 * 若目标进程已不存在，仅清理残留文件。返回进程是否已退出。
 */
export async function stopDaemon(entry: DaemonRegistry, timeoutMs = 5_000): Promise<boolean> {
  let targetable = false
  if (entry.pid !== process.pid && isProcessAlive(entry.pid)) {
    targetable = await probeDaemon(entry, 500) || isAssistsMcpProcess(entry.pid)
  }
  const aliveBefore = isProcessAlive(entry.pid)

  if (targetable && aliveBefore && entry.pid !== process.pid) {
    try { process.kill(entry.pid, 'SIGTERM') } catch { /* 进程已退出 */ }
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline && isProcessAlive(entry.pid)) await sleep(120)
    if (isProcessAlive(entry.pid)) {
      try { process.kill(entry.pid, 'SIGKILL') } catch { /* 进程已退出 */ }
      const killDeadline = Date.now() + 1_500
      while (Date.now() < killDeadline && isProcessAlive(entry.pid)) await sleep(100)
    }
  }

  const alive = isProcessAlive(entry.pid)
  await clearRegistry(entry.pid)
  // 进程仍活着时不能清掉它持有的锁，否则会拉起第二个 daemon。
  if (!alive) await clearInstanceLock(entry.pid)
  return !alive
}
