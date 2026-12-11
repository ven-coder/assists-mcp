/**
 * 电脑稳定身份：手机端按 computerId 记住 token，重连时复用，避免每次连接都生成新的授权记录。
 */

import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import path from 'node:path'
import { configDir } from './paths.js'

export type DaemonIdentity = { id: string; name: string }

function identityFile(): string {
  return path.join(configDir(), 'identity.json')
}

export async function loadOrCreateIdentity(): Promise<DaemonIdentity> {
  try {
    const parsed = JSON.parse(await readFile(identityFile(), 'utf8')) as Partial<DaemonIdentity>
    if (typeof parsed.id === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(parsed.id)) {
      return { id: parsed.id, name: typeof parsed.name === 'string' && parsed.name ? parsed.name : hostname() }
    }
  } catch { /* 首次运行或文件损坏 */ }
  await mkdir(configDir(), { recursive: true, mode: 0o700 })
  const identity: DaemonIdentity = { id: randomUUID(), name: hostname().slice(0, 80) }
  const file = identityFile()
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(temp, `${JSON.stringify(identity, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  await rename(temp, file)
  return identity
}
