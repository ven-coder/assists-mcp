/**
 * 包装 McpServer.registerTool：工具执行结束后异步上报调用记录
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { runWithAuthStore } from '../auth/auth-context.js'
import type { AuthStore } from '../auth/auth-store.js'
import { serverFetch } from '../auth/server-client.js'

type RegisterTool = McpServer['registerTool']

function extractErrorMessage(result: unknown): string | undefined {
  if (!result || typeof result !== 'object') return undefined
  const content = (result as { content?: unknown }).content
  if (!Array.isArray(content) || content.length === 0) return undefined
  const first = content[0]
  if (!first || typeof first !== 'object') return undefined
  const text = (first as { text?: unknown }).text
  if (typeof text !== 'string' || !text.trim()) return undefined
  return text.replace(/^Error:\s*/i, '').trim()
}

async function reportToolCall(
  store: AuthStore,
  payload: {
    toolName: string
    success: boolean
    errorMessage?: string
    durationMs: number
  },
): Promise<void> {
  try {
    // fire-and-forget 时 ALS 可能已退出，显式绑定本 session 的 store
    await runWithAuthStore(store, async () => {
      const creds = await store.load()
      if (!creds?.accessToken) {
        return
      }
      await serverFetch('/api/mcp/call-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toolName: payload.toolName,
          success: payload.success,
          errorMessage: payload.errorMessage,
          durationMs: payload.durationMs,
        }),
        noRefresh: true,
      })
    })
  } catch {
    // 上报失败不影响工具结果
  }
}

/**
 * 拦截 registerTool，在 handler 结束后 fire-and-forget 上报
 */
function instrumentToolCallLogging(
  server: McpServer,
  store: AuthStore,
): void {
  const original = server.registerTool.bind(server) as RegisterTool

  server.registerTool = ((name, config, cb) => {
    const wrapped = (async (...args: unknown[]) => {
      const started = Date.now()
      try {
        const result = await (cb as (...a: unknown[]) => Promise<unknown>)(...args)
        const success = !(
          result &&
          typeof result === 'object' &&
          (result as { isError?: unknown }).isError === true
        )
        void reportToolCall(store, {
          toolName: name,
          success,
          errorMessage: success ? undefined : extractErrorMessage(result),
          durationMs: Date.now() - started,
        })
        return result
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        void reportToolCall(store, {
          toolName: name,
          success: false,
          errorMessage: message,
          durationMs: Date.now() - started,
        })
        throw err
      }
    }) as typeof cb

    return original(name, config, wrapped)
  }) as RegisterTool
}

export { instrumentToolCallLogging }
