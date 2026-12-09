import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const dir = await mkdtemp(path.join(tmpdir(), 'assists-http-test-'))
const token = 'http-test-token-'.padEnd(40, 'y')
let child: ReturnType<typeof spawn> | undefined
let server: ReturnType<typeof createServer> | undefined
try {
  const keyPath = path.join(dir, 'key.pem')
  const certPath = path.join(dir, 'cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath,
    '-out', certPath, '-subj', '/CN=assists-http-test', '-days', '1'], { stdio: 'ignore' })
  const key = await readFile(keyPath)
  const certificate = await readFile(certPath, 'utf8')
  const deviceToken = 'device-token-'.padEnd(48, 'x')
  const heartbeats: string[] = []
  let phoneConnections = 0

  server = createServer({ key, cert: certificate }, (req, res) => {
    assert.equal(req.headers.authorization, `Bearer ${deviceToken}`)
    let data = ''
    req.on('data', (chunk) => { data += chunk })
    req.on('end', () => {
      const rpc = JSON.parse(data)
      if (rpc.action === 'connection_heartbeat') heartbeats.push(rpc.payload.sessionId)
      res.writeHead(200, { 'content-type': 'application/json' })
      const value = rpc.action === 'get_mcp_info' ? { model: 'fake-phone', protocolVersion: 1 } : null
      res.end(JSON.stringify({ version: 1, id: rpc.id, ok: true, data: value }))
    })
  })
  server.on('secureConnection', () => { phoneConnections++ })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')

  const config = path.join(dir, 'device.json')
  await writeFile(config, JSON.stringify({
    transport: 'lan', host: '127.0.0.1', port: address.port,
    certificate,
    certificateSha256: createHash('sha256').update(new X509Certificate(certificate).raw).digest('hex'),
    token: deviceToken,
  }))

  const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url))
  child = spawn(process.execPath, [entry, 'serve', '--device-transport', 'lan',
    '--listen', '127.0.0.1:0', '--token', token], {
    env: { ...process.env, HOME: dir, ASSISTS_MCP_DEVICE_CONFIG: config },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`daemon did not start: ${stderr}`)), 30_000)
    child!.once('error', reject)
    child!.once('exit', (code) => reject(new Error(`daemon exited (${code}): ${stderr}`)))
    child!.stderr!.on('data', (chunk) => {
      stderr += chunk.toString()
      const match = /url\s*=\s*(\S+)/.exec(stderr)
      if (match) { clearTimeout(timer); resolve(match[1]!) }
    })
  })
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/)

  // 无 token 必须被拒绝
  const unauthorized = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '0' } } }),
  })
  assert.equal(unauthorized.status, 401, 'missing bearer token must be rejected')
  await unauthorized.text()

  // 等 daemon 的首个心跳把共享连接建立起来，再让客户端并发调用，连接数才可判定
  const waitUntil = async (predicate: () => boolean, timeoutMs = 20_000): Promise<void> => {
    const start = Date.now()
    while (!predicate()) {
      if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the shared heartbeat')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  await waitUntil(() => heartbeats.length >= 1)

  const connect = async (name: string): Promise<Client> => {
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    })
    const client = new Client({ name, version: '0.0.0' })
    await client.connect(transport)
    return client
  }
  const first = await connect('agent-a')
  const second = await connect('agent-b')
  const callStatus = async (client: Client) => {
    const result = await client.callTool({ name: 'get_connection_status', arguments: {} })
    const text = (result.content as Array<{ type: string; text?: string }>)[0]?.text ?? ''
    assert.ok(text.includes('fake-phone'), `unexpected tool result: ${text}`)
    return text
  }

  const [a, b] = await Promise.all([callStatus(first), callStatus(second)])
  assert.ok(a.includes('"transport":"lan"'))
  assert.ok(b.includes('"transport":"lan"'))

  // 两个 session 共享同一条到手机的连接（心跳 + 两次工具调用都走它）
  assert.equal(phoneConnections, 1, `expected one shared device connection, got ${phoneConnections}`)
  assert.ok(heartbeats.length >= 1, 'shared heartbeat must run')

  await first.close()
  await second.close()
  console.log('Local HTTP multi-client daemon: PASSED')
} finally {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM')
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => { child!.kill('SIGKILL'); resolve() }, 5_000)
      child!.once('exit', () => { clearTimeout(timer); resolve() })
    })
  }
  if (server) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server!.close(() => resolve()))
  }
  await rm(dir, { recursive: true, force: true })
}
