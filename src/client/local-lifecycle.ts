type Cleanup = () => Promise<void>
const cleanups = new Set<Cleanup>()
let installed = false

async function cleanupAll(): Promise<void> {
  const pending = [...cleanups]
  cleanups.clear()
  await Promise.allSettled(pending.map((cleanup) => cleanup()))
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
