/**
 * daemon 注册表：daemon.json。
 *
 * 这是多个 Agent、手机发现、CLI 状态查询共用的唯一事实来源。
 * 端口可能因为占用而漂移，所以所有调用方都必须读这里，而不是假设固定端口。
 */

import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PACKAGE_VERSION } from '../config.js'
import { configDir, registryFile } from './paths.js'

export type DaemonTransport = 'adb' | 'lan' | 'auto'

export type DaemonRegistry = {
  schema: 1
  version: string
  pid: number
  startedAt: number
  mcpHost: string
  mcpPort: number
  /** stdio 代理使用的本地桥接端口（原始 MCP 流）。 */
  bridgePort: number
  /** 手机端发现/enroll 使用的局域网端口；无法监听时为 null。 */
  lanPort: number | null
  token: string
  hosts: string[]
  transport: DaemonTransport
  updatedAt: number
}

function isRegistry(value: unknown): value is DaemonRegistry {
  if (!value || typeof value !== 'object') return false
  const data = value as Partial<DaemonRegistry>
  return data.schema === 1 &&
    typeof data.version === 'string' &&
    Number.isInteger(data.pid) && (data.pid as number) > 0 &&
    Number.isInteger(data.mcpPort) && (data.mcpPort as number) > 0 &&
    Number.isInteger(data.bridgePort) && (data.bridgePort as number) > 0 &&
    (data.lanPort === null || (Number.isInteger(data.lanPort) && (data.lanPort as number) > 0)) &&
    typeof data.token === 'string' && data.token.length >= 32 &&
    Array.isArray(data.hosts) &&
    typeof data.startedAt === 'number'
}

export async function readRegistry(): Promise<DaemonRegistry | null> {
  try {
    const parsed = JSON.parse(await readFile(registryFile(), 'utf8')) as unknown
    return isRegistry(parsed) ? parsed : null
  } catch {
    return null
  }
}

export async function writeRegistry(entry: Omit<DaemonRegistry, 'schema' | 'updatedAt' | 'version'> & { version?: string }): Promise<void> {
  await mkdir(configDir(), { recursive: true, mode: 0o700 })
  const file = registryFile()
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`
  const data: DaemonRegistry = {
    schema: 1,
    version: entry.version ?? PACKAGE_VERSION,
    pid: entry.pid,
    startedAt: entry.startedAt,
    mcpHost: entry.mcpHost,
    mcpPort: entry.mcpPort,
    bridgePort: entry.bridgePort,
    lanPort: entry.lanPort,
    token: entry.token,
    hosts: entry.hosts,
    transport: entry.transport,
    updatedAt: Date.now(),
  }
  await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  await rename(temp, file)
}

/** 只清理属于指定 pid 的注册表，避免误删刚启动的新实例。 */
export async function clearRegistry(pid?: number): Promise<void> {
  if (pid !== undefined) {
    const current = await readRegistry()
    if (current && current.pid !== pid) return
  }
  await unlink(registryFile()).catch(() => undefined)
}

/** 带 token 的健康检查：端口通不算活，MCP 层能回包才算。 */
export async function probeDaemon(entry: DaemonRegistry, timeoutMs = 1500): Promise<boolean> {
  try {
    const response = await fetch(`http://${entry.mcpHost}:${entry.mcpPort}/health`, {
      headers: { authorization: `Bearer ${entry.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return false
    const body = await response.json() as { ok?: unknown; pid?: unknown }
    return body.ok === true && body.pid === entry.pid
  } catch {
    return false
  }
}

export async function readHealthyRegistry(timeoutMs = 1500): Promise<DaemonRegistry | null> {
  const entry = await readRegistry()
  if (!entry) return null
  return (await probeDaemon(entry, timeoutMs)) ? entry : null
}

export function registryPath(): string {
  return path.resolve(registryFile())
}
