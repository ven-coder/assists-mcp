/**
 * assists-mcp 运行配置（环境变量）
 * 仅支持经 assists-server 云端中继 + MCP OAuth RS
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let localMode = false
export type LocalTransport = 'adb' | 'lan' | 'auto'
let localDeviceTransport: LocalTransport | null = null

export function setLocalMode(value: boolean, transport: LocalTransport | null = null): void {
  localMode = value
  localDeviceTransport = value ? transport : null
}

export function isLocalMode(): boolean {
  return localMode
}

export function getLocalDeviceTransport(): LocalTransport | null {
  return localDeviceTransport
}

const DEFAULT_SERVER_URL = 'http://127.0.0.1:3001'
const DEFAULT_HTTP_PORT = 3100

export function getAssistsServerUrl(): string {
  const raw = process.env.ASSISTS_SERVER_URL?.trim()
  return (raw || DEFAULT_SERVER_URL).replace(/\/+$/, '')
}

export function getAssistsMcpHttpPort(): number {
  const raw = process.env.ASSISTS_MCP_HTTP_PORT?.trim()
  const n = raw ? parseInt(raw, 10) : DEFAULT_HTTP_PORT
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_HTTP_PORT
}

/** MCP Resource 标识（须与各客户端 MCP 配置 url 一致） */
export function getMcpResourceUrl(): string {
  const raw =
    process.env.ASSISTS_MCP_RESOURCE_URL?.trim() ||
    process.env.MCP_RESOURCE_URL?.trim() ||
    process.env.ASSISTS_MCP_PUBLIC_URL?.trim()
  if (raw) {
    return raw.replace(/\/+$/, '')
  }
  return `http://127.0.0.1:${getAssistsMcpHttpPort()}/mcp`
}

/**
 * OAuth Authorization Server issuer（与 server 的 OAUTH_ISSUER_URL 一致）
 * 本地联调通常指向 assists-server 直连地址
 */
export function getOAuthIssuerUrl(): string {
  const raw =
    process.env.ASSISTS_OAUTH_ISSUER_URL?.trim() ||
    process.env.OAUTH_ISSUER_URL?.trim()
  if (raw) {
    return raw.replace(/\/+$/, '')
  }
  return getAssistsServerUrl()
}

const FALLBACK_PACKAGE_VERSION = '0.8.9'

function readPackageVersion(): string {
  try {
    const parsed = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as { version?: unknown }
    if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim()
  } catch { /* 读取失败时退回内置版本，不影响启动 */ }
  return FALLBACK_PACKAGE_VERSION
}

/** 版本唯一事实来源为 package.json，避免与常量漂移导致 daemon 升级判断失效。 */
export const PACKAGE_VERSION = readPackageVersion()

/** 嵌入的 assistsx-js-docs 语料根目录（含 docs.config.json 与 docs/） */
export function getEmbeddedDocsRoot(): string {
  const raw = process.env.ASSISTS_MCP_DOCS_ROOT?.trim()
  if (raw) {
    return path.resolve(raw)
  }
  return path.join(isLocalMode() ? packageRoot : process.cwd(), 'embedded-docs')
}

/** 嵌入的 assists-docs（Assists Android）语料根目录 */
export function getEmbeddedAssistsDocsRoot(): string {
  const raw = process.env.ASSISTS_MCP_ASSISTS_DOCS_ROOT?.trim()
  if (raw) {
    return path.resolve(raw)
  }
  return path.join(isLocalMode() ? packageRoot : process.cwd(), 'embedded-assists-docs')
}

/** 嵌入的 assistsx-practices-docs（Vue 插件最佳实践）语料根目录 */
export function getEmbeddedPracticesDocsRoot(): string {
  const raw = process.env.ASSISTS_MCP_PRACTICES_DOCS_ROOT?.trim()
  if (raw) {
    return path.resolve(raw)
  }
  return path.join(isLocalMode() ? packageRoot : process.cwd(), 'embedded-assistsx-practices-docs')
}

/** 嵌入的 assistsx-skills 语料根目录（含 skills.config.json 与 skills/） */
export function getEmbeddedSkillsRoot(): string {
  const raw = process.env.ASSISTS_MCP_SKILLS_ROOT?.trim()
  if (raw) {
    return path.resolve(raw)
  }
  return path.join(isLocalMode() ? packageRoot : process.cwd(), 'embedded-skills')
}
