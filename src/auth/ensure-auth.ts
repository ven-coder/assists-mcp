/**
 * 确保已登录且订阅有效（云端中继）
 */

import { getAuthStore } from './auth-context.js'
import { serverFetchJson } from './server-client.js'
import { isLocalMode } from '../config.js'

export type AuthStatus = {
  authenticated: boolean
  subscriptionActive: boolean
  accountExpiresAt: string | null
  /** 会员服务总开关；缺省视为启用 */
  membershipEnabled: boolean
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const creds = await getAuthStore().load()
  if (!creds?.accessToken) {
    return {
      authenticated: false,
      subscriptionActive: false,
      accountExpiresAt: null,
      membershipEnabled: true,
    }
  }

  try {
    const data = await serverFetchJson<{
      accountExpiresAt: string | null
      subscriptionActive: boolean
      membershipEnabled?: boolean
    }>('/api/billing/me')
    const membershipEnabled = data.membershipEnabled !== false
    return {
      authenticated: true,
      // 会员关闭时服务端也会返回 active；本地再兜底一次
      subscriptionActive: membershipEnabled ? data.subscriptionActive : true,
      accountExpiresAt: data.accountExpiresAt,
      membershipEnabled,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/unauthorized|session expired|sign in/i.test(msg)) {
      return {
        authenticated: false,
        subscriptionActive: false,
        accountExpiresAt: null,
        membershipEnabled: true,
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
      'Not signed in. Complete MCP OAuth in the client (e.g. Cursor / Claude Code / Codex / OpenCode).',
    )
  }
}

/**
 * 云端中继工具调用前：登录 + 有效订阅（会员服务关闭时仅需登录）
 */
export async function ensureAuthAndSubscription(): Promise<void> {
  if (isLocalMode()) return
  const status = await fetchAuthStatus()
  if (!status.authenticated) {
    throw new Error(
      'Not signed in. Complete MCP OAuth in the client (e.g. Cursor / Claude Code / Codex / OpenCode).',
    )
  }
  if (!status.membershipEnabled) {
    return
  }
  if (!status.subscriptionActive) {
    throw new Error(
      '会员到期。请续费后继续使用云端 MCP 功能（设备中继与文档）。',
    )
  }
}
