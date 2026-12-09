import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes, X509Certificate } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { connect } from 'node:tls'
import { fileURLToPath } from 'node:url'
import selfsigned from 'selfsigned'

const dir = await mkdtemp(path.join(tmpdir(), 'assists-pair-test-'))
const file = path.join(dir, 'device.json')
const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url))
const child = spawn(process.execPath, [entry, 'pair', '--device-transport', 'lan'], {
  env: { ...process.env, HOME: dir, ASSISTS_MCP_DEVICE_CONFIG: file }, stdio: ['ignore', 'pipe', 'pipe'],
})
try {
  let stderr = ''
  const code = await new Promise<{ port: number; fingerprint: string; secret: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Pairing server did not start')), 20_000)
    child.once('error', reject)
    child.once('exit', (code) => { if (code !== 0) reject(new Error(`Pairing exited: ${stderr}`)) })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
      for (const line of stderr.split('\n')) {
        if (line.startsWith('assists1:')) {
          clearTimeout(timer)
          resolve(JSON.parse(Buffer.from(line.trim().slice('assists1:'.length), 'base64url').toString('utf8')))
          break
        }
      }
    })
  })
  const phone = selfsigned.generate([{ name: 'commonName', value: 'Test device' }], { keySize: 2048, algorithm: 'sha256' })
  const token = randomBytes(32).toString('base64url')
  async function submit(secret: string): Promise<string> {
    const body = JSON.stringify({ secret, token, certificate: phone.cert, port: 39173 })
    return new Promise<string>((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port: code.port, rejectUnauthorized: false }, () => {
      const fingerprint = createHash('sha256').update(socket.getPeerCertificate().raw).digest('hex')
      if (fingerprint !== code.fingerprint) { socket.destroy(); reject(new Error('Wrong pairing certificate')); return }
      socket.write(`POST /pair HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)
    })
    let data = ''
    socket.on('data', (chunk) => { data += chunk })
    socket.on('end', () => resolve(data))
    socket.on('error', reject)
    })
  }
  assert.match(await submit('incorrect'), /HTTP\/1\.1 400/)
  const response = await submit(code.secret)
  assert.match(response, /HTTP\/1\.1 200/)
  const saved = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(saved.token, token)
  assert.equal(saved.certificateSha256, createHash('sha256').update(new X509Certificate(phone.cert).raw).digest('hex'))
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0)
  console.log('Local pairing and credential storage: PASSED')
} finally {
  child.kill()
  await rm(dir, { recursive: true, force: true })
}
