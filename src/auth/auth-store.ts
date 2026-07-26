/**
 * MCP 云端凭证存储：stdio 落盘，HTTP session 用内存隔离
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

export type AuthStore = {
  load(): Promise<AuthCredentials | null>
  save(accessToken: string, refreshToken: string): Promise<AuthCredentials>
  clear(): Promise<void>
}

function toCredentials(
  accessToken: string,
  refreshToken: string,
): AuthCredentials {
  return {
    accessToken,
    refreshToken,
    savedAt: new Date().toISOString(),
  }
}

/** stdio：持久化到 ~/.assists-mcp/credentials.json */
export function createFileAuthStore(): AuthStore {
  return {
    async load(): Promise<AuthCredentials | null> {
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
    },

    async save(
      accessToken: string,
      refreshToken: string,
    ): Promise<AuthCredentials> {
      await mkdir(STORE_DIR, { recursive: true })
      const payload = toCredentials(accessToken, refreshToken)
      await writeFile(STORE_FILE, JSON.stringify(payload, null, 2), 'utf8')
      return payload
    },

    async clear(): Promise<void> {
      try {
        await unlink(STORE_FILE)
      } catch {
        // 文件不存在时忽略
      }
    },
  }
}

/** HTTP：每个 Streamable HTTP session 独立内存凭证 */
export function createMemoryAuthStore(): AuthStore {
  let credentials: AuthCredentials | null = null
  return {
    async load(): Promise<AuthCredentials | null> {
      return credentials
    },

    async save(
      accessToken: string,
      refreshToken: string,
    ): Promise<AuthCredentials> {
      credentials = toCredentials(accessToken, refreshToken)
      return credentials
    },

    async clear(): Promise<void> {
      credentials = null
    },
  }
}
