/**
 * 从请求解析 / 校验 MCP OAuth Bearer（JWT 形态与过期，验签由 assists-server 负责）
 */

import type { IncomingMessage } from 'node:http'

export function extractBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization
  if (!header || typeof header !== 'string') return null
  const m = /^Bearer\s+(.+)$/i.exec(header.trim())
  return m?.[1]?.trim() || null
}

type JwtPayload = {
  exp?: number
  lt?: string
  sub?: string
}

export function decodeJwtPayload(token: string): JwtPayload | null {
  try {
    const part = token.split('.')[1]
    if (!part) return null
    const json = Buffer.from(part, 'base64url').toString('utf8')
    return JSON.parse(json) as JwtPayload
  } catch {
    return null
  }
}

/** 形态检查：须为 mcp access，且未过期 */
export function isUsableMcpAccessToken(token: string): boolean {
  const payload = decodeJwtPayload(token)
  if (!payload?.sub) return false
  if (payload.lt !== undefined && payload.lt !== 'mcp') return false
  if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
    return false
  }
  return true
}
