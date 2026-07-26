/**
 * 当前 MCP 工具调用绑定的 AuthStore（AsyncLocalStorage）
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import type { AuthStore } from './auth-store.js'

const authStoreAls = new AsyncLocalStorage<AuthStore>()

/** 在 store 上下文中执行（工具 handler / 异步上报） */
export function runWithAuthStore<T>(store: AuthStore, fn: () => T): T {
  return authStoreAls.run(store, fn)
}

/** 读取当前绑定的 AuthStore；未绑定时抛错 */
export function getAuthStore(): AuthStore {
  const store = authStoreAls.getStore()
  if (!store) {
    throw new Error(
      'AuthStore is not bound. Tool handlers must run inside runWithAuthStore.',
    )
  }
  return store
}
