type Cleanup = () => Promise<void>
const cleanups = new Set<Cleanup>()
let installed = false
/** 常驻 daemon 的 stdin 是 /dev/null，不能把 stdin 结束当成退出信号。 */
let daemon = false

export function setDaemonMode(value: boolean): void { daemon = value }

async function cleanupAll(): Promise<void> {
  while (cleanups.size) {
    const cleanup = cleanups.values().next().value as Cleanup
    cleanups.delete(cleanup)
    try { await cleanup() } catch { /* 清理失败不影响其余清理任务 */ }
  }
}

export function registerLocalCleanup(cleanup: Cleanup): () => void {
  cleanups.add(cleanup)
  if (!installed) {
    installed = true
    process.once('SIGINT', () => { void cleanupAll().finally(() => process.exit(130)) })
    process.once('SIGTERM', () => { void cleanupAll().finally(() => process.exit(143)) })
    if (!daemon) process.stdin.once('end', () => { void cleanupAll() })
  }
  return () => { cleanups.delete(cleanup) }
}
