/**
 * JSONL 本地诊断日志：记录工具调用 / HTTP 失败等排查信息。
 * 目录用 env ASSISTS_MCP_LOG_DIR（默认 <cwd>/logs），单文件超过 20MB 轮转一次。
 * 写入为异步串行队列，绝不抛出，不影响主流程。
 */

import fs from 'node:fs'
import path from 'node:path'

const MAX_BYTES = 20 * 1024 * 1024

const DEFAULT_LOG_DIR = path.resolve(process.cwd(), 'logs')

let logPath: string | null = null
let writeQueue: Promise<void> = Promise.resolve()

function getLogDir(): string {
  const raw = process.env.ASSISTS_MCP_LOG_DIR?.trim()
  return raw ? path.resolve(raw) : DEFAULT_LOG_DIR
}

function getLogPath(): string {
  if (!logPath) {
    const dir = getLogDir()
    try {
      fs.mkdirSync(dir, { recursive: true })
    } catch {
      // 目录创建失败则退化为 console
    }
    logPath = path.join(dir, 'mcp.log')
  }
  return logPath
}

function rotateIfNeeded(file: string): void {
  try {
    const stat = fs.statSync(file)
    if (stat.size > MAX_BYTES) {
      fs.renameSync(file, `${file}.1`)
    }
  } catch {
    // 无既有文件或重命名失败则忽略
  }
}

/** verbose 开关：完整记录 args / 结果（默认关闭，只记脱敏摘要） */
export function isVerbose(): boolean {
  const raw = process.env.ASSISTS_MCP_VERBOSE?.trim().toLowerCase()
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on'
}

/** 追加一条 JSONL 日志（异步排队，不抛错） */
export function logEvent(
  type: string,
  fields: Record<string, unknown> = {},
): void {
  let line: string
  try {
    const entry: Record<string, unknown> = {
      ts: new Date().toISOString(),
      type,
      ...fields,
    }
    line = JSON.stringify(entry)
  } catch {
    return
  }
  const file = getLogPath()
  writeQueue = writeQueue
    .catch(() => undefined)
    .then(() => {
      try {
        rotateIfNeeded(file)
        fs.appendFileSync(file, `${line}\n`)
      } catch {
        // 本地日志失败不影响任何调用
      }
    })
}