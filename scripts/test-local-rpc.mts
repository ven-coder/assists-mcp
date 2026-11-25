import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { setLocalMode } from '../src/config.js'
import { localHeartbeat, localRpc } from '../src/client/local-rpc.js'
import { captureCurrentPageWithImage, executeJs } from '../src/client/node-service.js'

const dir = await mkdtemp(path.join(tmpdir(), 'assists-rpc-test-'))
try {
  const keyPath = path.join(dir, 'key.pem')
  const certPath = path.join(dir, 'cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath,
    '-out', certPath, '-subj', '/CN=assists-test', '-days', '1'], { stdio: 'ignore' })
  const key = await readFile(keyPath)
  const certificate = await readFile(certPath, 'utf8')
  const token = 'test-token-'.padEnd(48, 'x')
  const heartbeats: Array<{ sessionId: string; transport: string; offline: boolean }> = []
  let oldPhone = false
  const server = createServer({ key, cert: certificate }, (req, res) => {
    assert.equal(req.headers.authorization, `Bearer ${token}`)
    let data = ''
    req.on('data', (chunk) => { data += chunk })
    req.on('end', () => {
      const rpc = JSON.parse(data)
      if (rpc.action === 'connection_heartbeat') {
        if (oldPhone) { res.writeHead(400); res.end(); return }
        heartbeats.push(rpc.payload)
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      const value = rpc.action === 'capture_page'
        ? { nodes: { text: 'test', children: [] }, image: { base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' }, scope: 'active_window' }
        : rpc.action === 'js_run' ? { ok: true, result: rpc.payload.code }
        : { action: rpc.action }
      res.end(JSON.stringify({ version: 1, id: rpc.id, ok: true, data: value }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const config = path.join(dir, 'device.json')
    await writeFile(config, JSON.stringify({ transport: 'lan', host: '127.0.0.1', port: address.port,
      certificate, certificateSha256: createHash('sha256').update(new X509Certificate(certificate).raw).digest('hex'), token }))
    process.env.ASSISTS_MCP_DEVICE_CONFIG = config
    setLocalMode(true, 'lan')
    assert.deepEqual(await localRpc('get_mcp_info'), { action: 'get_mcp_info' })
    await localHeartbeat('session-1')
    await localHeartbeat('session-1', true)
    assert.deepEqual(heartbeats, [
      { sessionId: 'session-1', transport: 'lan', offline: false },
      { sessionId: 'session-1', transport: 'lan', offline: true },
    ])
    oldPhone = true
    await assert.rejects(localHeartbeat('session-1'), /HTTP 400/)
    assert.deepEqual(await localRpc('get_mcp_info'), { action: 'get_mcp_info' })
    oldPhone = false
    const capture = await captureCurrentPageWithImage('local')
    assert.equal(capture.nodes.text, 'test')
    assert.deepEqual(capture.screen, { width: 1, height: 1 })
    assert.deepEqual(await executeJs('local', { code: 'return 1' }), { ok: true, result: 'return 1' })
    const wrongConfig = path.join(dir, 'wrong-device.json')
    await writeFile(wrongConfig, JSON.stringify({ transport: 'lan', host: '127.0.0.1', port: address.port,
      certificate, certificateSha256: '0'.repeat(64), token }))
    const configUrl = pathToFileURL(fileURLToPath(new URL('../dist/config.js', import.meta.url))).href
    const rpcUrl = pathToFileURL(fileURLToPath(new URL('../dist/client/local-rpc.js', import.meta.url))).href
    const code = `import {setLocalMode} from ${JSON.stringify(configUrl)}; import {localRpc} from ${JSON.stringify(rpcUrl)}; setLocalMode(true,'lan'); try { await localRpc('get_mcp_info'); process.exit(1) } catch (e) { if (!String(e).includes('certificate')) process.exit(2) }`
    const wrong = spawn(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, ASSISTS_MCP_DEVICE_CONFIG: wrongConfig }, stdio: 'ignore',
    })
    assert.equal(await new Promise((resolve) => wrong.once('exit', resolve)), 0, 'wrong fingerprint must be rejected')
    console.log('Authenticated local RPC: PASSED')
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
  }
} finally {
  delete process.env.ASSISTS_MCP_DEVICE_CONFIG
  await rm(dir, { recursive: true, force: true })
}
