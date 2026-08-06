/**
 * MCP 云端凭证：每个 Streamable HTTP session 内存隔离
 * 由 Cursor OAuth Bearer 灌入；refresh 由 Cursor 持有
 */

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

/** 每 session 独立内存凭证 */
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
