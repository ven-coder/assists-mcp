import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { parseAdbDevices } from '../src/client/adb-device.js'

assert.deepEqual(parseAdbDevices('List of devices attached\nusb-1\tdevice\nusb-2\tunauthorized\n'), [
  { serial: 'usb-1', state: 'device' },
  { serial: 'usb-2', state: 'unauthorized' },
])

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url))
// 常驻 daemon 会把配对记录写在 HOME 下，测试必须隔离 HOME，避免读到真实设备。
// 同时禁用 daemon：stdio 测试若拉起 detached daemon，测试结束后它会继续在局域网广播，手机就会看到「两台电脑」。
const home = await mkdtemp(path.join(tmpdir(), 'assists-stdio-home-'))
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [entry, '--mode', 'local', '--device-transport', 'lan'],
  cwd: tmpdir(),
  env: {
    HOME: home,
    ASSISTS_MCP_DAEMON: '0',
    ASSISTS_MCP_DEVICE_CONFIG: path.join(tmpdir(), `assists-missing-${process.pid}.json`),
  },
  stderr: 'pipe',
})
const client = new Client({ name: 'local-stdio-test', version: '1.0.0' })

try {
  await client.connect(transport)
  const status = await client.callTool({ name: 'auth_status', arguments: {} })
  assert.equal(status.structuredContent?.mode, 'local')
  assert.equal(status.structuredContent?.authenticationRequired, false)
  const pairStatus = await client.callTool({ name: 'pair_device', arguments: { action: 'status' } })
  assert.equal(pairStatus.structuredContent?.status, 'idle')
  const tools = await client.listTools()
  for (const name of ['list_plugins', 'install_lan_plugin', 'run_plugin', 'get_plugin_logs']) {
    const description = tools.tools.find((tool) => tool.name === name)?.description || ''
    assert.doesNotMatch(description, /OAuth Connect|cloud MCP relay/i, `${name} must describe local mode`)
  }

  const resources = await client.listResources()
  assert.ok(resources.resources.length > 0, 'offline resources should load outside the package directory')
  const document = resources.resources.find((item) => item.uri.startsWith('assistsx-js-docs://'))
  assert.ok(document, 'JavaScript documentation should be available')
  const content = await client.readResource({ uri: document.uri })
  assert.ok(content.contents.length > 0)

  const device = await client.callTool({ name: 'get_connection_status', arguments: {} })
  assert.equal(device.isError, true)
  assert.match(JSON.stringify(device.content), /not paired/i)
  console.log('Local stdio and offline resources: PASSED')
} finally {
  await client.close()
  await rm(home, { recursive: true, force: true }).catch(() => undefined)
}
