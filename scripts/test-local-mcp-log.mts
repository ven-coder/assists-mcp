/**
 * 本地 MCP 连接日志回归：
 * 1) 默认写入 ASSISTS_MCP_LOG_DIR/local-mcp.log
 * 2) 超过 1MB 时只保留最新内容（不生成 .1、旧行被丢弃）
 * 3) token / 证书绝不落盘
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const dir = await mkdtemp(path.join(tmpdir(), 'assists-local-mcp-log-'))
process.env.ASSISTS_MCP_LOG_DIR = dir

const {
  LOCAL_MCP_LOG_MAX_BYTES,
  flushLocalMcpLog,
  localMcpLogPath,
  logLocalMcp,
} = await import('../src/utils/local-mcp-logger.js')

try {
  assert.equal(localMcpLogPath(), path.join(dir, 'local-mcp.log'))

  logLocalMcp('connect_start', { device: 'd937d904', mode: 'auto' })
  await flushLocalMcpLog()
  const text = await readFile(localMcpLogPath(), 'utf8')
  assert.match(text, /"event":"connect_start"/)
  assert.match(text, /"device":"d937d904"/)

  // 需要被过滤的敏感字段不落盘
  logLocalMcp('rpc_ok', { token: 'super-secret-token-value', action: 'get_mcp_info' })
  logLocalMcp('debug', { certificate: '-----BEGIN CERTIFICATE-----abc' })
  await flushLocalMcpLog()
  const safe = await readFile(localMcpLogPath(), 'utf8')
  assert.doesNotMatch(safe, /super-secret-token-value|BEGIN CERTIFICATE/)

  // 写满后只保留最新 1MB
  const marker = 'oldest-line-must-be-dropped'
  logLocalMcp('marker', { value: marker })
  const chunk = 'x'.repeat(800)
  for (let i = 0; i < 1600; i++) logLocalMcp('noise', { i, chunk })
  logLocalMcp('latest', { done: true })
  await flushLocalMcpLog()

  const size = (await stat(localMcpLogPath())).size
  assert.ok(size <= LOCAL_MCP_LOG_MAX_BYTES, `log size ${size} must stay <= ${LOCAL_MCP_LOG_MAX_BYTES}`)
  const latest = await readFile(localMcpLogPath(), 'utf8')
  assert.doesNotMatch(latest, new RegExp(marker), 'oldest content should be dropped')
  assert.match(latest, /"event":"latest"/, 'latest content must be kept')
  assert.equal((await stat(`${localMcpLogPath()}.1`).catch(() => null)), null, 'must not keep .1 history file')

  console.log('Local MCP log file: PASSED')
} finally {
  delete process.env.ASSISTS_MCP_LOG_DIR
  await rm(dir, { recursive: true, force: true })
}
