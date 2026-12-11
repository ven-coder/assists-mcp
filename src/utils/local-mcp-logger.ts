/**
 * 本地 MCP 连接诊断日志（JSONL，一行一个事件）。
 *
 * 文件位置：
 *   - 环境变量 ASSISTS_MCP_LOG_DIR 指定目录时：<目录>/local-mcp.log
 *   - 默认：~/.config/assists-mcp/logs/local-mcp.log（daemon 与 stdio 回退一致）
 *
 * 上限 1MB：写满后丢弃最旧内容、只保留最新约 0.9MB，不生成 .1 历史文件；
 * 写入为异步串行队列，失败不会影响连接主流程。
 *
 * 排查常用命令：
 *   tail -n 100 ~/.config/assists-mcp/logs/local-mcp.log
 *   grep '"event":"connect_fail"' ~/.config/assists-mcp/logs/local-mcp.log | tail
 *   grep 'd937d904' ~/.config/assists-mcp/logs/local-mcp.log
 *
 * 注意：token、证书、完整授权 ID 一律不写入；设备/授权只记前 8 位。
 */

import fs from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

/** 单文件硬上限 1MB；超出后保留最新内容。 */
export const LOCAL_MCP_LOG_MAX_BYTES = 1024 * 1024
/** 截断后保留的最新内容大小，留出写入余量。 */
const LOCAL_MCP_LOG_KEEP_BYTES = 900 * 1024

let logPath: string | null = null
let writeQueue: Promise<void> = Promise.resolve()

function getLogDir(): string {
  const raw = process.env.ASSISTS_MCP_LOG_DIR?.trim()
  if (raw) return path.resolve(raw)
  return path.join(homedir(), '.config', 'assists-mcp', 'logs')
}

function getLogPath(): string {
  if (!logPath) {
    const dir = getLogDir()
    try {
      fs.mkdirSync(dir, { recursive: true })
    } catch {
      // 目录创建失败时仍返回路径，写入阶段会静默失败并退化为无日志。
    }
    logPath = path.join(dir, 'local-mcp.log')
  }
  return logPath
}

/** 当前日志文件路径（测试与文档用）。 */
export function localMcpLogPath(): string {
  return getLogPath()
}

/** 只保留最新约 0.9MB，按行边界截断，原子替换。 */
function trimToLatest(file: string): void {
  try {
    const buffer = fs.readFileSync(file)
    if (buffer.length <= LOCAL_MCP_LOG_MAX_BYTES) return
    const tail = buffer.subarray(Math.max(0, buffer.length - LOCAL_MCP_LOG_KEEP_BYTES))
    const firstNewline = tail.indexOf(0x0a)
    const kept = firstNewline >= 0 ? tail.subarray(firstNewline + 1) : tail
    const temp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(temp, kept)
    fs.renameSync(temp, file)
  } catch {
    // 截断失败时宁可继续追加，也不能阻塞连接流程。
  }
}

/**
 * 追加一条本地 MCP 连接事件。
 * 字段应只包含排查所需的上下文（设备 ID 前 8 位、transport、host、port、耗时、错误原因等）。
 */
export function logLocalMcp(event: string, fields: Record<string, unknown> = {}): void {
  let line: string
  try {
    line = JSON.stringify({ ts: new Date().toISOString(), event, ...fields })
  } catch {
    return
  }
  if (line.includes('"token"') || line.includes('BEGIN CERTIFICATE')) return
  const file = getLogPath()
  const bytes = Buffer.byteLength(line) + 1
  writeQueue = writeQueue
    .catch(() => undefined)
    .then(() => {
      try {
        let size = 0
        try { size = fs.statSync(file).size } catch { /* 首次写入时文件尚不存在 */ }
        if (size + bytes > LOCAL_MCP_LOG_MAX_BYTES) trimToLatest(file)
        fs.appendFileSync(file, `${line}\n`)
      } catch {
        // 写日志失败不影响任何 MCP 调用。
      }
    })
}

/** 等待写队列落盘（测试与 CLI 读取前使用）。 */
export function flushLocalMcpLog(): Promise<void> {
  return writeQueue.catch(() => undefined)
}

/** 设备/授权 ID 统一取前 8 位，避免日志过长或泄露完整凭据。 */
export function shortLogId(value: string | null | undefined, length = 8): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed.slice(0, length) : null
}
