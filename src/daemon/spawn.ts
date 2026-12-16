/**
 * 拉起常驻 daemon，并等待它真正可用（注册表 + 健康检查）。
 *
 * 注意：detached 子进程绝对不能继承 stdout —— stdio 模式下 stdout 是 MCP JSON-RPC 通道，
 * 日志混进去会直接让客户端解析失败，因此 stdout/stderr 全部重定向到日志文件。
 *
 * 版本自愈：发现健康 daemon 版本比当前客户端旧时，停止旧 daemon 并拉起当前版本的 daemon；
 * daemon 版本更新或相同时直接复用，避免本地源码与 npx 两套配置互相降级/反复重启。
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PACKAGE_VERSION } from '../config.js'
import { logEvent } from '../utils/file-logger.js'
import { logLocalMcp } from '../utils/local-mcp-logger.js'
import { daemonLogDir, registryFile } from './paths.js'
import { readHealthyRegistry, readRegistry, type DaemonRegistry, type DaemonTransport } from './registry.js'
import { shouldUpgradeDaemon } from './version.js'
import { sleep, stopDaemon } from './daemon-control.js'
import { isProcessAlive } from './instance-lock.js'

const MAX_DAEMON_ATTEMPTS = 3
const STALE_REGISTRY_GRACE_MS = 5_000

function resolveEntry(): string {
  const argvEntry = process.argv[1]
  if (argvEntry && /index\.(js|ts)$/.test(argvEntry) && existsSync(argvEntry)) return path.resolve(argvEntry)
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.js')
}

export function daemonEntry(): string {
  return resolveEntry()
}

async function spawnDaemon(transport: DaemonTransport): Promise<number> {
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
  const pid = child.pid
  child.unref()
  await handle.close().catch(() => undefined)
  if (!pid) throw new Error(`Failed to spawn assists-mcp daemon. See ${logFile}`)
  return pid
}

async function waitForHealthy(timeoutMs: number): Promise<DaemonRegistry | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ready = await readHealthyRegistry(Math.min(500, Math.max(100, deadline - Date.now())))
    if (ready) return ready
    if (Date.now() < deadline) await sleep(250)
  }
  return null
}

export async function ensureDaemon(transport: DaemonTransport, timeoutMs = 20_000): Promise<DaemonRegistry> {
  for (let attempt = 0; attempt < MAX_DAEMON_ATTEMPTS; attempt++) {
    const healthy = await readHealthyRegistry(800)
    if (healthy) {
      if (!shouldUpgradeDaemon(healthy.version, PACKAGE_VERSION)) {
        if (transport !== 'auto' && healthy.transport !== 'auto' && healthy.transport !== transport) {
          const detail = { requested: transport, daemon: healthy.transport, pid: healthy.pid, version: healthy.version }
          logEvent('daemon_transport_mismatch', detail)
          logLocalMcp('daemon_transport_mismatch', detail)
          console.error(`assists-mcp: reusing daemon on pid ${healthy.pid} with transport ${healthy.transport} ` +
            `(requested ${transport}; run "assists-mcp daemon restart --device-transport ${transport}" to switch)`)
        }
        return healthy
      }
      logEvent('daemon_upgrade_start', { pid: healthy.pid, fromVersion: healthy.version, toVersion: PACKAGE_VERSION })
      logLocalMcp('daemon_upgrade_start', { pid: healthy.pid, fromVersion: healthy.version, toVersion: PACKAGE_VERSION })
      const stopped = await stopDaemon(healthy)
      if (!stopped) {
        logEvent('daemon_upgrade_failed', { pid: healthy.pid, reason: 'stop_failed' })
        logLocalMcp('daemon_upgrade_failed', { pid: healthy.pid, reason: 'stop_failed' })
        return healthy
      }
      logEvent('daemon_upgrade_stopped', { pid: healthy.pid, version: healthy.version })
      logLocalMcp('daemon_upgrade_stopped', { pid: healthy.pid, version: healthy.version })
    } else {
      const stale = await readRegistry()
      if (stale) {
        const ageMs = Date.now() - (stale.updatedAt || stale.startedAt || 0)
        logEvent('daemon_stale_registry', {
          pid: stale.pid, version: stale.version, alive: isProcessAlive(stale.pid), ageMs,
        })
        // 刚写入的 registry 可能只是另一个客户端正在拉起 daemon，给它一点时间；
        // 超过宽限期仍不健康才视为残留进程并清理。
        if (ageMs > STALE_REGISTRY_GRACE_MS) {
          await stopDaemon(stale, 2_000)
        }
      }
    }

    let spawnedPid: number
    try {
      spawnedPid = await spawnDaemon(transport)
    } catch (error) {
      logEvent('daemon_spawn_failed', { message: error instanceof Error ? error.message : String(error) })
      throw error
    }
    logEvent('daemon_spawned', { pid: spawnedPid, transport, version: PACKAGE_VERSION, attempt })

    const ready = await waitForHealthy(timeoutMs)
    if (ready) {
      if (!shouldUpgradeDaemon(ready.version, PACKAGE_VERSION)) {
        if (attempt > 0) {
          logEvent('daemon_upgrade_ok', { pid: ready.pid, version: ready.version })
          logLocalMcp('daemon_upgrade_ok', { pid: ready.pid, version: ready.version })
        }
        return ready
      }
      logEvent('daemon_upgrade_race', {
        pid: ready.pid, version: ready.version, expectedVersion: PACKAGE_VERSION, attempt,
      })
      continue
    }
    const stale = await readRegistry()
    const detail = stale
      ? `registry exists (pid ${stale.pid}, port ${stale.mcpPort}) but health check failed`
      : `no registry at ${registryFile()}`
    throw new Error(`Daemon did not become ready: ${detail}. See ${path.join(daemonLogDir(), 'daemon.log')}`)
  }

  const healthy = await readHealthyRegistry(800)
  if (healthy) {
    logEvent('daemon_upgrade_incomplete', {
      pid: healthy.pid, version: healthy.version, expectedVersion: PACKAGE_VERSION,
    })
    return healthy
  }
  throw new Error(`Daemon did not become ready after ${MAX_DAEMON_ATTEMPTS} attempts. ` +
    `See ${path.join(daemonLogDir(), 'daemon.log')}`)
}
