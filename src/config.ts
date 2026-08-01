/**
 * assists-mcp 运行配置（环境变量）
 * 仅支持经 assists-server 云端中继
 */

import path from 'node:path'

export type AssistsMcpTransport = 'stdio' | 'http'
/** 授权完成后用于跳回的客户端标识 */
export type AssistsMcpClient =
  | 'cursor'
  | 'opencode'
  | 'claude'
  | 'claude-desktop'

const DEFAULT_SERVER_URL = 'http://127.0.0.1:3001'
const DEFAULT_HTTP_PORT = 3100
const KNOWN_CLIENTS: AssistsMcpClient[] = [
  'cursor',
  'opencode',
  'claude',
  'claude-desktop',
]

function parseTransport(raw: string | undefined): AssistsMcpTransport {
  const v = (raw ?? 'stdio').trim().toLowerCase()
  return v === 'http' ? 'http' : 'stdio'
}

export function getAssistsServerUrl(): string {
  const raw = process.env.ASSISTS_SERVER_URL?.trim()
  return (raw || DEFAULT_SERVER_URL).replace(/\/+$/, '')
}

export function getAssistsMcpTransport(): AssistsMcpTransport {
  return parseTransport(process.env.ASSISTS_MCP_TRANSPORT)
}

export function isHttpTransport(): boolean {
  return getAssistsMcpTransport() === 'http'
}

export function getAssistsMcpHttpPort(): number {
  const raw = process.env.ASSISTS_MCP_HTTP_PORT?.trim()
  const n = raw ? parseInt(raw, 10) : DEFAULT_HTTP_PORT
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_HTTP_PORT
}

function parseMcpClient(raw: string | undefined): AssistsMcpClient | null {
  const v = (raw ?? '').trim().toLowerCase()
  // claude-cli 与 claude 同义（Claude Code 终端）
  if (v === 'claude-cli') {
    return 'claude'
  }
  return (KNOWN_CLIENTS as string[]).includes(v)
    ? (v as AssistsMcpClient)
    : null
}

/**
 * 授权页 client 参数：优先显式入参 / ASSISTS_MCP_CLIENT，否则尝试从环境推断
 */
export function resolveAssistsMcpClient(
  override?: string | null,
): AssistsMcpClient | null {
  const fromArg = parseMcpClient(override ?? undefined)
  if (fromArg) {
    return fromArg
  }
  const fromEnv = parseMcpClient(process.env.ASSISTS_MCP_CLIENT)
  if (fromEnv) {
    return fromEnv
  }
  // Cursor Agent / VS Code 调试常见环境
  if (
    process.env.CURSOR_TRACE_ID ||
    process.env.CURSOR_AGENT ||
    process.env.VSCODE_PID
  ) {
    return 'cursor'
  }
  return null
}

export const PACKAGE_VERSION = '0.7.2'

/** 嵌入的 assistsx-js-docs 语料根目录（含 docs.config.json 与 docs/） */
export function getEmbeddedDocsRoot(): string {
  const raw = process.env.ASSISTS_MCP_DOCS_ROOT?.trim()
  if (raw) {
    return path.resolve(raw)
  }
  return path.join(process.cwd(), 'embedded-docs')
}

/** 嵌入的 assists-docs（Assists Android）语料根目录 */
export function getEmbeddedAssistsDocsRoot(): string {
  const raw = process.env.ASSISTS_MCP_ASSISTS_DOCS_ROOT?.trim()
  if (raw) {
    return path.resolve(raw)
  }
  return path.join(process.cwd(), 'embedded-assists-docs')
}
