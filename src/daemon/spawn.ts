/**
 * 拉起常驻 daemon，并等待它真正可用（注册表 + 健康检查）。
 *
 * 注意：detached 子进程绝对不能继承 stdout —— stdio 模式下 stdout 是 MCP JSON-RPC 通道，
 * 日志混进去会直接让客户端解析失败，因此 stdout/stderr 全部重定向到日志文件。
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { daemonLogDir, registryFile } from './paths.js'
import { readHealthyRegistry, readRegistry, type DaemonRegistry, type DaemonTransport } from './registry.js'

function resolveEntry(): string {
  const argvEntry = process.argv[1]
  if (argvEntry && /index\.(js|ts)$/.test(argvEntry) && existsSync(argvEntry)) return path.resolve(argvEntry)
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.js')
}

export function daemonEntry(): string {
  return resolveEntry()
}

export async function ensureDaemon(transport: DaemonTransport, timeoutMs = 20_000): Promise<DaemonRegistry> {
  const healthy = await readHealthyRegistry(800)
  if (healthy) return healthy

  await mkdir(daemonLogDir(), { recursive: true, mode: 0o700 })
  const logFile = path.join(daemonLogDir(), 'daemon.log')
  const handle = await open(logFile, 'a')
  const entry = resolveEntry()
  const child = spawn(process.execPath, [entry, 'serve', '--device-transport', transport], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', handle.fd, handle.fd],
    env: {
      ...process.env,
      ASSISTS_MCP_DAEMON: '1',
      ASSISTS_MCP_LOG_DIR: daemonLogDir(),
    },
  })
  child.unref()
  await handle.close().catch(() => undefined)

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ready = await readHealthyRegistry(500)
    if (ready) return ready
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const stale = await readRegistry()
  const detail = stale
    ? `registry exists (pid ${stale.pid}, port ${stale.mcpPort}) but health check failed`
    : `no registry at ${registryFile()}`
  throw new Error(`Daemon did not become ready: ${detail}. See ${logFile}`)
}
