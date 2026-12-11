import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

// 免扫码模式下 pair_device 不再拉起二维码页面，只返回「附近电脑」接入指引；
// 测试必须禁用共享 daemon：否则 stdio 代理会留下 detached daemon 继续在局域网广播，
// 手机「附近电脑」就会多出一台不存在的电脑。
const dir = await mkdtemp(path.join(tmpdir(), 'assists-pair-tool-'))
const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url))
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [entry, '--mode', 'local', '--device-transport', 'lan'],
  stderr: 'pipe',
  env: {
    ...Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => item[1] !== undefined)),
    HOME: dir,
    ASSISTS_MCP_DAEMON: '0',
    ASSISTS_MCP_DEVICE_CONFIG: path.join(dir, 'device.json'),
  },
})
const client = new Client({ name: 'pair-tool-test', version: '1' })
try {
  await client.connect(transport)
  const result = await client.callTool({ name: 'pair_device', arguments: {} })
  assert.equal(result.isError, undefined)
  assert.equal(result.structuredContent?.status, 'waiting')
  assert.equal(result.structuredContent?.transport, 'lan')
  assert.match(String(result.structuredContent?.hint), /附近电脑/)
  const status = await client.callTool({ name: 'pair_device', arguments: { action: 'status' } })
  assert.equal(status.structuredContent?.status, 'idle')
  console.log('MCP pair_device LAN guidance and status: PASSED')
} finally {
  await client.close()
  await rm(dir, { recursive: true, force: true })
}
