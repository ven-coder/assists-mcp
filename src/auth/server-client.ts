/**
 * assists-server HTTP 客户端：Bearer 鉴权，401 时 refresh
 */

import { getAssistsServerUrl } from '../config.js'
import { getAuthStore } from './auth-context.js'
import type { AuthStore } from './auth-store.js'
import { getTraceId } from '../utils/trace.js'
import { logEvent } from '../utils/file-logger.js'

export type ServerEnvelope<T> = {
  success: boolean
  data?: T
  message?: string
  code?: string
  error?: string
}

type SoybeanEnvelope<T> = {
  code: string
  msg: string
  data: T | null
}

const SESSION_REPLACED = 'SESSION_REPLACED'
const SUBSCRIPTION_EXPIRED = 'SUBSCRIPTION_EXPIRED'
const SESSION_ACCESS_TOKEN_HEADER = 'x-assists-access-token'
const SESSION_REFRESH_TOKEN_HEADER = 'x-assists-refresh-token'

/** 按 AuthStore 隔离 refresh，避免多 session 互相阻塞/污染 */
const refreshChains = new WeakMap<AuthStore, Promise<unknown>>()
const tokenSaveChains = new WeakMap<AuthStore, Promise<void>>()

function getJwtExp(token: string): number | null {
  try {
    const payloadPart = token.split('.')[1]
    if (!payloadPart) return null
    const payload = JSON.parse(
      Buffer.from(payloadPart, 'base64url').toString('utf8'),
    ) as { exp?: unknown }
    return typeof payload.exp === 'number' ? payload.exp : null
  } catch {
    return null
  }
}

async function saveTokenPairIfNewer(
  store: AuthStore,
  accessToken: string,
  refreshToken: string,
): Promise<boolean> {
  if (!accessToken || !refreshToken) return false
  let saved = false
  const previous = tokenSaveChains.get(store) ?? Promise.resolve()
  const currentSave = previous.catch(() => undefined).then(async () => {
    const current = await store.load()
    const nextExp = getJwtExp(refreshToken)
    const currentExp = current?.refreshToken
      ? getJwtExp(current.refreshToken)
      : null
    if (nextExp !== null && currentExp !== null && nextExp < currentExp) {
      return
    }
    await store.save(accessToken, refreshToken)
    saved = true
  })
  tokenSaveChains.set(store, currentSave)
  await currentSave
  return saved
}

async function saveRotatedTokens(
  store: AuthStore,
  response: Response,
): Promise<void> {
  const accessToken = response.headers.get(SESSION_ACCESS_TOKEN_HEADER) ?? ''
  const refreshToken = response.headers.get(SESSION_REFRESH_TOKEN_HEADER) ?? ''
  await saveTokenPairIfNewer(store, accessToken, refreshToken)
}

function normalizeBaseUrl(baseUrl?: string): string {
  return (baseUrl ?? getAssistsServerUrl()).replace(/\/+$/, '')
}

function bodyPreview(bodyText: string): string {
  if (bodyText.length <= 1200) return bodyText
  return `${bodyText.slice(0, 1200)}…[len=${bodyText.length}]`
}

async function refreshAccessToken(
  store: AuthStore,
  refreshToken: string,
): Promise<{
  accessToken: string
  refreshToken: string
}> {
  const url = `${normalizeBaseUrl()}/auth/refreshToken`
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    logEvent('server_fetch_network_error', {
      traceId: getTraceId(),
      method: 'POST',
      url,
      error: msg,
    })
    throw new Error(`Failed to reach assists-server at ${url}: ${msg}`)
  }

  const body = (await response.json().catch(() => null)) as SoybeanEnvelope<{
    token: string
    refreshToken: string
  }> | null

  if (!body || body.code !== '0000' || !body.data?.token || !body.data.refreshToken) {
    await store.clear()
    throw new Error(
      body?.msg ||
        'Session expired. Complete MCP OAuth (e.g. Cursor / Claude Code / Codex / OpenCode Connect) to sign in again.',
    )
  }

  await saveTokenPairIfNewer(store, body.data.token, body.data.refreshToken)
  const saved = await store.load()
  return {
    accessToken: saved?.accessToken ?? body.data.token,
    refreshToken: saved?.refreshToken ?? body.data.refreshToken,
  }
}

async function getAccessToken(store: AuthStore): Promise<string | null> {
  const creds = await store.load()
  return creds?.accessToken ?? null
}

async function refreshOnce(store: AuthStore): Promise<string | null> {
  const prev = refreshChains.get(store) ?? Promise.resolve(null)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  refreshChains.set(store, gate)
  await prev.catch(() => undefined)
  try {
    const creds = await store.load()
    if (!creds?.refreshToken) {
      return null
    }
    const next = await refreshAccessToken(store, creds.refreshToken)
    return next.accessToken
  } finally {
    release()
  }
}

function shouldRetryAuth(status: number): boolean {
  return status === 401
}

export type ServerRequestInit = Omit<RequestInit, 'headers'> & {
  headers?: Record<string, string>
  /** 跳过 Bearer（少数公开探测接口） */
  skipAuth?: boolean
  /** 401 时不尝试 refresh */
  noRefresh?: boolean
}

/**
 * 带 Bearer 的 fetch；401 SESSION_REPLACED / expired 时自动 refresh 并重试一次
 */
export async function serverFetch(
  path: string,
  init: ServerRequestInit = {},
): Promise<Response> {
  const store = getAuthStore()
  const url = path.startsWith('http')
    ? path
    : `${normalizeBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`

  const doFetch = async (token: string | null): Promise<Response> => {
    const headers: Record<string, string> = {
      ...(init.headers ?? {}),
    }
    if (!init.skipAuth && token) {
      headers.Authorization = `Bearer ${token}`
    }
    try {
      return await fetch(url, { ...init, headers })
    } catch (err) {
      logEvent('server_fetch_network_error', {
        traceId: getTraceId(),
        method: init.method ?? 'GET',
        url,
        error: err instanceof Error ? err.message : String(err),
      })
      throw err
    }
  }

  let token = init.skipAuth ? null : await getAccessToken(store)
  let response = await doFetch(token)
  await saveRotatedTokens(store, response)

  if (!init.skipAuth && !init.noRefresh && shouldRetryAuth(response.status)) {
    const refreshed = await refreshOnce(store)
    if (refreshed) {
      token = refreshed
      response = await doFetch(token)
      await saveRotatedTokens(store, response)
    }
  }

  return response
}

export async function serverFetchJson<T>(
  path: string,
  init: ServerRequestInit = {},
): Promise<T> {
  const url = path.startsWith('http')
    ? path
    : `${normalizeBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`
  const response = await serverFetch(path, init)
  const bodyText = await response.text().catch(() => '')
  let parsed: ServerEnvelope<T> | null = null
  if (bodyText) {
    try {
      parsed = JSON.parse(bodyText) as ServerEnvelope<T>
    } catch {
      parsed = null
    }
  }

  if (!response.ok || !parsed?.success) {
    const summary = parsed?.message?.trim()
    const detail = parsed?.error?.trim()
    const message =
      (summary && detail && summary !== detail
        ? `${summary}: ${detail}`
        : summary || detail) ||
      bodyText ||
      response.statusText ||
      `HTTP ${response.status}`
    const code = parsed?.code ? ` (${parsed.code})` : ''
    logEvent('server_fetch_failed', {
      traceId: getTraceId(),
      method: init.method ?? 'GET',
      url,
      status: response.status,
      code: parsed?.code ?? null,
      message,
      body: bodyPreview(bodyText),
    })
    if (parsed?.code === SUBSCRIPTION_EXPIRED) {
      throw new Error(`会员到期${code}。请续费后继续使用云端中继。`)
    }
    throw new Error(`${message}${code}`)
  }

  return parsed.data as T
}

export { SESSION_REPLACED, SUBSCRIPTION_EXPIRED }
