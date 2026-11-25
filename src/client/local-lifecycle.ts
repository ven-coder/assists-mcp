type Cleanup = () => Promise<void>
const cleanups = new Set<Cleanup>()
let installed = false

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
    process.stdin.once('end', () => { void cleanupAll() })
  }
  return () => { cleanups.delete(cleanup) }
}
