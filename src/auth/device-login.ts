/**
 * MCP 设备码登录：POST device/code →（可选本机打开浏览器）→ 轮询 device/token
 */

import { spawn } from 'node:child_process'
import {
  getAssistsServerUrl,
  resolveAssistsMcpClient,
  type AssistsMcpClient,
} from '../config.js'
import { getAuthStore } from './auth-context.js'

export type DeviceCodeResponse = {
  device_code: string
  user_code: string
  verification_uri: string
  expires_in: number
}

export type DeviceLoginResult = {
  accessToken: string
  refreshToken: string
  userCode: string
  verificationUri: string
}

export type DeviceLoginStarted = {
  userCode: string
  verificationUri: string
  expiresIn: number
  /** 后台轮询完成（或失败）的 Promise；调用方通常不 await */
  completion: Promise<DeviceLoginResult>
}

const POLL_INTERVAL_MS = 2000
const MAX_POLL_MS = 10 * 60 * 1000

/**
 * 在 MCP 进程所在机器打开默认浏览器。
 * 仅 stdio（本机子进程）有意义；HTTP 远端容器内调用无效。
 */
export function openLocalBrowser(url: string): void {
  const platform = process.platform
  let cmd: string
  let args: string[]
  if (platform === 'darwin') {
    cmd = 'open'
    args = [url]
  } else if (platform === 'win32') {
    cmd = 'cmd'
    args = ['/c', 'start', '', url]
  } else {
    cmd = 'xdg-open'
    args = [url]
  }
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
    // spawn 异步 error（如容器内无 xdg-open）必须监听，否则会拖垮整个 MCP 进程
    child.on('error', () => {
      // 忽略：仍可通过 verification_uri 由 Agent 在用户本机打开
    })
    child.unref()
  } catch {
    // 无法打开浏览器时仍可通过 verification_uri 手动访问
  }
}

async function requestDeviceCode(): Promise<DeviceCodeResponse> {
  const url = `${getAssistsServerUrl()}/api/mcp/auth/device/code`
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to reach assists-server at ${url}: ${msg}`)
  }

  const body = (await response.json().catch(() => null)) as {
    success?: boolean
    data?: DeviceCodeResponse
    message?: string
  } | null

  if (!response.ok || !body?.success || !body.data?.device_code) {
    throw new Error(
      body?.message ||
        `Failed to create device code (HTTP ${response.status})`,
    )
  }
  return body.data
}

async function pollDeviceToken(deviceCode: string): Promise<{
  token: string
  refreshToken: string
}> {
  const started = Date.now()
  const url =
    `${getAssistsServerUrl()}/api/mcp/auth/device/token` +
    `?device_code=${encodeURIComponent(deviceCode)}`

  while (Date.now() - started < MAX_POLL_MS) {
    let response: Response
    try {
      response = await fetch(url, { method: 'GET' })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(`Failed to poll device token: ${msg}`)
    }

    const body = (await response.json().catch(() => null)) as {
      success?: boolean
      code?: string
      message?: string
      data?: { token: string; refreshToken: string }
    } | null

    if (response.status === 202 || body?.code === 'AUTHORIZATION_PENDING') {
      await sleep(POLL_INTERVAL_MS)
      continue
    }

    if (body?.success && body.data?.token && body.data.refreshToken) {
      return body.data
    }

    if (body?.code === 'EXPIRED') {
      throw new Error('Device code expired. Run auth_login again.')
    }
    if (body?.code === 'ALREADY_CONSUMED') {
      throw new Error('Device code already consumed. Run auth_login again.')
    }

    throw new Error(
      body?.message ||
        `Device login failed (HTTP ${response.status})`,
    )
  }

  throw new Error('Device login timed out waiting for approval.')
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 在授权链接上附带 client，供管理端授权后引导跳回 */
function withClientQuery(
  verificationUri: string,
  client: AssistsMcpClient | null,
): string {
  if (!client) {
    return verificationUri
  }
  try {
    const url = new URL(verificationUri)
    url.searchParams.set('client', client)
    return url.toString()
  } catch {
    const sep = verificationUri.includes('?') ? '&' : '?'
    return `${verificationUri}${sep}client=${encodeURIComponent(client)}`
  }
}

/**
 * 创建设备码并立刻返回授权链接；token 轮询在后台进行。
 * Agent 必须在用户本机用默认浏览器打开 verificationUri（勿依赖远端 MCP 进程开浏览器）。
 */
export async function startDeviceLogin(options?: {
  /** 仅当 MCP 跑在用户本机（stdio）时有效 */
  openBrowserInMcpProcess?: boolean
  client?: string | null
  onVerificationReady?: (info: {
    userCode: string
    verificationUri: string
  }) => void | Promise<void>
}): Promise<DeviceLoginStarted> {
  const code = await requestDeviceCode()
  const client = resolveAssistsMcpClient(options?.client)
  const verificationUri = withClientQuery(code.verification_uri, client)
  console.error(
    `[auth_login] Approve in browser: ${verificationUri} (user_code=${code.user_code})`,
  )
  await options?.onVerificationReady?.({
    userCode: code.user_code,
    verificationUri,
  })

  if (options?.openBrowserInMcpProcess) {
    openLocalBrowser(verificationUri)
  }

  // 捕获当前 session 的 AuthStore，避免后台任务脱离 ALS
  const store = getAuthStore()
  const completion = (async (): Promise<DeviceLoginResult> => {
    const tokens = await pollDeviceToken(code.device_code)
    await store.save(tokens.token, tokens.refreshToken)
    return {
      accessToken: tokens.token,
      refreshToken: tokens.refreshToken,
      userCode: code.user_code,
      verificationUri,
    }
  })()

  completion.catch((err) => {
    const msg = err instanceof Error ? err.message : String(err)
    console.error(`[auth_login] Background poll failed: ${msg}`)
  })

  return {
    userCode: code.user_code,
    verificationUri,
    expiresIn: code.expires_in,
    completion,
  }
}

/**
 * 完整设备码登录（阻塞至批准）。主要用于 stdio 本机场景。
 */
export async function runDeviceLogin(options?: {
  openBrowser?: boolean
  client?: string | null
  onVerificationReady?: (info: {
    userCode: string
    verificationUri: string
  }) => void | Promise<void>
}): Promise<DeviceLoginResult> {
  const started = await startDeviceLogin({
    openBrowserInMcpProcess: options?.openBrowser !== false,
    client: options?.client,
    onVerificationReady: options?.onVerificationReady,
  })
  return started.completion
}
