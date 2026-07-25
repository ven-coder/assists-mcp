/**
 * cloud 模式：POST /api/mcp/relay { action, payload }
 */

import { ensureAuthAndSubscription } from '../auth/ensure-auth.js'
import { serverFetchJson } from '../auth/server-client.js'

export type RelayRequest = {
  action: string
  payload?: unknown
}

export async function relayRpc<T = unknown>(
  action: string,
  payload?: unknown,
): Promise<T> {
  await ensureAuthAndSubscription()
  return serverFetchJson<T>('/api/mcp/relay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, payload: payload ?? null }),
  })
}
