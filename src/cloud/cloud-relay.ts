/**
 * cloud 模式：POST /api/mcp/relay { action, payload }
 */

import { ensureAuthAndSubscription } from '../auth/ensure-auth.js'
import { serverFetchJson } from '../auth/server-client.js'
import { getTraceId } from '../utils/trace.js'
import { isLocalMode } from '../config.js'
import { localRpc } from '../client/local-rpc.js'

export type RelayRequest = {
  action: string
  payload?: unknown
}

export async function relayRpc<T = unknown>(
  action: string,
  payload?: unknown,
): Promise<T> {
  if (isLocalMode()) {
    return localRpc<T>(action, payload)
  }
  await ensureAuthAndSubscription()
  return serverFetchJson<T>('/api/mcp/relay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      payload: payload ?? null,
      // 贯穿 traceId：服务端复用为 WS rpc requestId，关联整条链路
      traceId: getTraceId(),
    }),
  })
}
