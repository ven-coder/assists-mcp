/**
 * cloud 模式：确保已登录且订阅有效
 */

import { isCloudMode } from '../config.js'
import { loadCredentials } from './auth-store.js'
import { serverFetchJson } from './server-client.js'

export type AuthStatus = {
  authenticated: boolean
  subscriptionActive: boolean
  accountExpiresAt: string | null
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const creds = await loadCredentials()
  if (!creds?.accessToken) {
    return {
      authenticated: false,
      subscriptionActive: false,
      accountExpiresAt: null,
    }
  }

  try {
    const data = await serverFetchJson<{
      accountExpiresAt: string | null
      subscriptionActive: boolean
    }>('/api/billing/me')
    return {
      authenticated: true,
      subscriptionActive: data.subscriptionActive,
      accountExpiresAt: data.accountExpiresAt,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/unauthorized|session expired|sign in/i.test(msg)) {
      return {
        authenticated: false,
        subscriptionActive: false,
        accountExpiresAt: null,
      }
    }
    throw err
  }
}

/** cloud 模式：仅要求已登录 */
export async function ensureAuthenticated(): Promise<void> {
  if (!isCloudMode()) {
    return
  }

  const status = await fetchAuthStatus()
  if (!status.authenticated) {
    throw new Error(
      'Not signed in to assists-server. Run auth_login first.',
    )
  }
}

/**
 * cloud relay 工具调用前调用；local 模式直接返回
 */
export async function ensureAuthAndSubscription(): Promise<void> {
  if (!isCloudMode()) {
    return
  }

  const status = await fetchAuthStatus()
  if (!status.authenticated) {
    throw new Error(
      'Not signed in to assists-server. Run auth_login first.',
    )
  }
  if (!status.subscriptionActive) {
    throw new Error(
      'Subscription expired. Renew your plan to use cloud MCP relay.',
    )
  }
}
