/**
 * MCP 云端凭证持久化：~/.assists-mcp/credentials.json
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'

const STORE_DIR = join(homedir(), '.assists-mcp')
const STORE_FILE = join(STORE_DIR, 'credentials.json')

export type AuthCredentials = {
  accessToken: string
  refreshToken: string
  savedAt: string
}

export async function loadCredentials(): Promise<AuthCredentials | null> {
  try {
    const raw = await readFile(STORE_FILE, 'utf8')
    const data = JSON.parse(raw) as AuthCredentials
    if (!data?.accessToken || !data?.refreshToken) {
      return null
    }
    return data
  } catch {
    return null
  }
}

export async function saveCredentials(
  accessToken: string,
  refreshToken: string,
): Promise<AuthCredentials> {
  await mkdir(STORE_DIR, { recursive: true })
  const payload: AuthCredentials = {
    accessToken,
    refreshToken,
    savedAt: new Date().toISOString(),
  }
  await writeFile(STORE_FILE, JSON.stringify(payload, null, 2), 'utf8')
  return payload
}

export async function clearCredentials(): Promise<void> {
  try {
    await unlink(STORE_FILE)
  } catch {
    // 文件不存在时忽略
  }
}
