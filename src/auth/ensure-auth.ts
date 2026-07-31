/**
 * 确保已登录且订阅有效（云端中继）
 */

import { getAuthStore } from './auth-context.js'
import { serverFetchJson } from './server-client.js'

export type AuthStatus = {
  authenticated: boolean
  subscriptionActive: boolean
  accountExpiresAt: string | null
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const creds = await getAuthStore().load()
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

/** 仅要求已登录 */
export async function ensureAuthenticated(): Promise<void> {
  const status = await fetchAuthStatus()
  if (!status.authenticated) {
    throw new Error(
      'Not signed in to assists-server. Run auth_login first.',
    )
  }
}

/**
 * 云端中继工具调用前：登录 + 有效订阅
 */
export async function ensureAuthAndSubscription(): Promise<void> {
  const status = await fetchAuthStatus()
  if (!status.authenticated) {
    throw new Error(
      'Not signed in to assists-server. Run auth_login first.',
    )
  }
  if (!status.subscriptionActive) {
    throw new Error(
      'Subscription expired. Renew your plan to use cloud MCP features (device relay and docs).',
    )
  }
}
