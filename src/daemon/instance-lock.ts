/**
 * 单实例仲裁。
 *
 * 端口会因占用而漂移，不能靠「bind 同一个端口」判断是否已有 daemon；
 * 用独占创建的锁文件 + pid 存活检查，进程崩溃后锁文件可被下一个进程接管。
 */

import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { configDir, lockFile } from './paths.js'

type LockContent = { pid: number; startedAt: number }

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM 说明进程存在，只是没有信号权限。
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export async function readInstanceLock(): Promise<LockContent | undefined> {
  try {
    const parsed = JSON.parse(await readFile(lockFile(), 'utf8')) as Partial<LockContent>
    if (Number.isInteger(parsed.pid) && (parsed.pid as number) > 0) {
      return { pid: parsed.pid as number, startedAt: Number(parsed.startedAt) || 0 }
    }
  } catch { /* 缺失或损坏都按无锁处理 */ }
  return undefined
}

/** 清理锁文件；指定 pid 时只清理属于该 pid 的锁，避免误删新实例的锁。 */
export async function clearInstanceLock(pid?: number): Promise<void> {
  if (pid !== undefined) {
    const current = await readInstanceLock()
    if (current && current.pid !== pid) return
  }
  await unlink(lockFile()).catch(() => undefined)
}

/**
 * 抢到锁返回 release；已有存活实例返回 null。
 * 锁文件损坏、pid 已退出、pid 被复用（进程启动时间对不上）都会被视为过期。
 */
export async function acquireInstanceLock(): Promise<(() => Promise<void>) | null> {
  await mkdir(configDir(), { recursive: true, mode: 0o700 })
  const content: LockContent = { pid: process.pid, startedAt: Date.now() }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(lockFile(), JSON.stringify(content), { flag: 'wx', mode: 0o600 })
      return async () => {
        const current = await readInstanceLock()
        if (current?.pid === process.pid) await unlink(lockFile()).catch(() => undefined)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const existing = await readInstanceLock()
      if (existing && isProcessAlive(existing.pid)) return null
      await unlink(lockFile()).catch(() => undefined)
    }
  }
  return null
}
