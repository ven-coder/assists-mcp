/**
 * 包装 McpServer.registerTool：
 *  1) 每次调用生成 traceId（ALS 传播到 relay 请求，关联整条链路）
 *  2) 写本地 JSONL 诊断日志（开始 / 结果 / 异常，含堆栈）
 *  3) 调用结束后 fire-and-forget 上报记录到 /api/mcp/call-logs（带 traceId）
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { runWithAuthStore } from '../auth/auth-context.js'
import type { AuthStore } from '../auth/auth-store.js'
import { serverFetch } from '../auth/server-client.js'
import { createTraceId, runWithTrace } from './trace.js'
import { isVerbose, logEvent } from './file-logger.js'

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

/**
 * args 脱敏摘要：不记原始 JS code / 长文本，除非 ASSISTS_MCP_VERBOSE=1
 */
function summarizeArgs(args: unknown): unknown {
  if (args === undefined || args === null) return args
  if (typeof args !== 'object') return args
  const obj = args as Record<string, unknown>
  if (isVerbose()) {
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, v === undefined ? null : v]),
    )
  }
  const keys: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) {
      keys[k] = String(v)
    } else if (typeof v === 'string') {
      keys[k] = v.length > 32 ? `str(${v.length})` : v
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      keys[k] = String(v)
    } else if (Array.isArray(v)) {
      keys[k] = `array(${v.length})`
    } else {
      keys[k] = typeof v
    }
  }
  return keys
}

async function reportToolCall(
  store: AuthStore,
  payload: {
    toolName: string
    traceId: string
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
          traceId: payload.traceId,
          success: payload.success,
          errorMessage: payload.errorMessage,
          durationMs: payload.durationMs,
        }),
        noRefresh: true,
      })
    })
  } catch (err) {
    // 上报失败计入本地诊断日志，不再静默丢失
    logEvent('call_log_report_failed', {
      traceId: payload.traceId,
      toolName: payload.toolName,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * 拦截 registerTool：trace + 本地日志 + 结束后上报
 */
function instrumentToolCallLogging(
  server: McpServer,
  store: AuthStore,
): void {
  const original = server.registerTool.bind(server) as RegisterTool

  server.registerTool = ((name, config, cb) => {
    const wrapped = (async (...args: unknown[]) => {
      const started = Date.now()
      const traceId = createTraceId()
      const argsSummary = summarizeArgs(args[0])

      logEvent('tool_call_start', {
        traceId,
        toolName: name,
        args: argsSummary,
      })

      try {
        const result = await runWithTrace(traceId, async () =>
          (cb as (...a: unknown[]) => Promise<unknown>)(...args),
        )
        const success = !(
          result &&
          typeof result === 'object' &&
          (result as { isError?: unknown }).isError === true
        )
        const errorMessage = success ? undefined : extractErrorMessage(result)
        const durationMs = Date.now() - started
        logEvent('tool_call_end', {
          traceId,
          toolName: name,
          success,
          errorMessage: errorMessage ?? null,
          durationMs,
        })
        void reportToolCall(store, {
          toolName: name,
          traceId,
          success,
          errorMessage,
          durationMs,
        })
        return result
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const stack = err instanceof Error ? err.stack : undefined
        const durationMs = Date.now() - started
        logEvent('tool_call_error', {
          traceId,
          toolName: name,
          error: message,
          stack: stack ?? null,
          durationMs,
        })
        void reportToolCall(store, {
          toolName: name,
          traceId,
          success: false,
          errorMessage: message,
          durationMs,
        })
        throw err
      }
    }) as typeof cb

    return original(name, config, wrapped)
  }) as RegisterTool
}

export { instrumentToolCallLogging }