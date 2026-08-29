/**
 * 每次 MCP 工具调用的 traceId（AsyncLocalStorage 传播到 relay 请求 / 日志）
 */

import { randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'

const traceAls = new AsyncLocalStorage<string>()

export function createTraceId(): string {
  return randomUUID()
}

/** 在 traceId 上下文中执行（工具 handler 及其异步调用链） */
export function runWithTrace<T>(traceId: string, fn: () => T): T {
  return traceAls.run(traceId, fn)
}

/** 读取当前绑定的 traceId；未绑定上下文中返回 undefined */
export function getTraceId(): string | undefined {
  return traceAls.getStore()
}

/** 有上下文用上下文，否则新生成（兜底）；供 HTTP/report 等 ALS 外场景使用 */
export function resolveTraceId(): string {
  return getTraceId() ?? createTraceId()
}