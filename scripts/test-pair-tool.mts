import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { connect } from 'node:tls'
import { fileURLToPath } from 'node:url'
import selfsigned from 'selfsigned'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const dir = await mkdtemp(path.join(tmpdir(), 'assists-pair-tool-'))
const openCommand = process.platform === 'darwin' ? 'open' : 'xdg-open'
if (process.platform !== 'win32') await writeFile(path.join(dir, openCommand), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url))
const transport = new StdioClientTransport({ command: process.execPath,
  args: [entry, '--mode', 'local', '--device-transport', 'lan'], stderr: 'pipe',
  env: { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    HOME: dir,
    PATH: `${dir}${path.delimiter}${process.env.PATH ?? ''}`,
    ASSISTS_MCP_DEVICE_CONFIG: path.join(dir, 'device.json') } })
const client = new Client({ name: 'pair-tool-test', version: '1' })
try {
  await client.connect(transport)
  const result = await client.callTool({ name: 'pair_device', arguments: {} })
  assert.equal(result.isError, undefined)
  const url = String(result.structuredContent?.url)
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  const denied = await fetch(url, { headers: { Origin: 'https://example.com' } })
  assert.equal(denied.status, 403)
  const page = await (await fetch(url)).text()
  assert.match(page, /Assists MCP 配对/)
  const english = await fetch(url, { headers: { 'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.5' } })
  assert.equal(english.headers.get('content-language'), 'en')
  assert.match(await english.text(), /Manual pairing data/)
  const chinese = await fetch(url, { headers: { 'Accept-Language': 'en;q=0.4,zh-CN;q=0.9' } })
  assert.equal(chinese.headers.get('content-language'), 'zh-CN')
  assert.match(await chinese.text(), /手动配对信息/)
  const code = /<pre>(assists1:[A-Za-z0-9_-]+)<\/pre>/.exec(page)?.[1]
  assert.ok(code)
  const pair = JSON.parse(Buffer.from(code.slice('assists1:'.length), 'base64url').toString('utf8'))
  const cert = selfsigned.generate([{ name: 'commonName', value: 'Test device' }], { keySize: 2048, algorithm: 'sha256' })
  const body = JSON.stringify({ secret: pair.secret, token: randomBytes(32).toString('base64url'), certificate: cert.cert, port: 39173 })
  const response = await new Promise<string>((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port: pair.port, rejectUnauthorized: false }, () => {
      if (createHash('sha256').update(socket.getPeerCertificate().raw).digest('hex') !== pair.fingerprint) {
        socket.destroy(); reject(new Error('Wrong pairing certificate')); return
      }
      socket.write(`POST /pair HTTP/1.1\r\nHost: localhost\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)
    })
    let value = ''
    socket.on('data', (chunk) => { value += chunk })
    socket.on('end', () => resolve(value))
    socket.on('error', reject)
  })
  assert.match(response, /HTTP\/1\.1 200/)
  const status = await client.callTool({ name: 'pair_device', arguments: { action: 'status' } })
  assert.equal(status.structuredContent?.status, 'paired')
  console.log('MCP pairing page and status: PASSED')
} finally {
  await client.close()
  await rm(dir, { recursive: true, force: true })
}
