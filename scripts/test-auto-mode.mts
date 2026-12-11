import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import selfsigned from 'selfsigned'

if (process.platform === 'win32') { console.log('Auto fixture test skipped on Windows'); process.exit(0) }
const dir = await mkdtemp(path.join(tmpdir(), 'assists-auto-test-'))
const records = path.join(dir, '.config', 'assists-mcp', 'devices')
await mkdir(records, { recursive: true })
const pair = selfsigned.generate([{ name: 'commonName', value: 'Auto test' }], { keySize: 2048, algorithm: 'sha256' })
const fingerprint = createHash('sha256').update(new X509Certificate(pair.cert).raw).digest('hex')
const token = 'test-token-'.padEnd(48, 'x')
const reportedTransports: string[] = []
const server = createServer({ key: pair.private, cert: pair.cert }, (req, res) => {
  assert.equal(req.headers.authorization, `Bearer ${token}`)
  let body = ''
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => { const data = JSON.parse(body); if (data.action === 'connection_heartbeat') reportedTransports.push(data.payload.transport); res.end(JSON.stringify({ version: 1, id: data.id, ok: true, data: { action: data.action } })) })
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
try {
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const device = { host: '127.0.0.1', port: address.port, certificate: pair.cert, certificateSha256: fingerprint, token }
  await writeFile(path.join(records, `${fingerprint}-adb.json`), JSON.stringify({ ...device, transport: 'adb', serial: 'test-device' }))
  await writeFile(path.join(records, `${fingerprint}-lan.json`), JSON.stringify({ ...device, transport: 'lan' }))
  await writeFile(path.join(dir, 'adb'), `#!/bin/sh
if [ "$1" = devices ]; then printf 'List of devices attached\\n%s\\n' "$FAKE_ADB_DEVICES"; exit 0; fi
if [ "$3" = forward ] && [ "$4" = tcp:0 ]; then printf '%s\\n' "$FAKE_ADB_PORT"; exit 0; fi
exit 0
`, { mode: 0o700 })
  const config = pathToFileURL(fileURLToPath(new URL('../dist/config.js', import.meta.url))).href
  const rpc = pathToFileURL(fileURLToPath(new URL('../dist/client/local-rpc.js', import.meta.url))).href
  const code = `import {setLocalMode} from ${JSON.stringify(config)}; import {localRpc,localHeartbeat,getActualLocalTransport} from ${JSON.stringify(rpc)}; setLocalMode(true,process.env.TEST_MODE); try { await localRpc('get_mcp_info'); await localHeartbeat('test-session'); console.log(getActualLocalTransport()) } catch(e) {console.error(String(e));process.exitCode=1}`
  async function run(devices: string, adbPort: number, mode = 'auto') {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, HOME: dir, PATH: `${dir}${path.delimiter}${process.env.PATH ?? ''}`, FAKE_ADB_DEVICES: devices, FAKE_ADB_PORT: String(adbPort), TEST_MODE: mode },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = '', err = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    const exit = await new Promise<number | null>((resolve) => child.once('exit', resolve))
    return { exit, out: out.trim(), err }
  }
  assert.deepEqual((await run('test-device\tdevice', address.port)).out, 'adb')
  assert.deepEqual((await run('', address.port)).out, 'lan')
  assert.deepEqual((await run('test-device\tdevice', 1)).out, 'lan')
  assert.deepEqual(reportedTransports, ['adb', 'lan', 'lan'])
  await rm(path.join(records, `${fingerprint}-lan.json`))
  assert.deepEqual((await run('usb-serial\tdevice', address.port)).out, 'adb', 'a single USB device can replace the saved wireless ADB serial')
  assert.deepEqual((await run('usb-serial\tdevice', address.port, 'adb')).out, 'adb', 'fixed ADB mode also accepts a changed serial')
  const unrelated = 'a'.repeat(64)
  await writeFile(path.join(records, `${unrelated}-lan.json`), JSON.stringify({ ...device, certificateSha256: unrelated, transport: 'lan' }))
  const noFallback = await run('test-device\tdevice', 1)
  assert.equal(noFallback.exit, 1)
  assert.match(noFallback.err, /unreachable|Pair it over LAN/i)
  await writeFile(path.join(records, `${fingerprint}-lan.json`), JSON.stringify({ ...device, transport: 'lan' }))
  const ambiguous = await run('', address.port)
  assert.equal(ambiguous.exit, 0)
  assert.equal(ambiguous.out, 'lan')
  // 多台 USB 设备 + 选中设备只有局域网记录：不能因为 adb 侧有歧义就整体失败。
  // 真机现象：两台手机同时插 USB 时，用 Wi-Fi 扫码配对新手机后一直显示未连接，拔掉一台才恢复。
  await rm(path.join(records, `${fingerprint}-adb.json`))
  const lanOnlyWithTwoUsb = await run('a-serial\tdevice\nb-serial\tdevice', 1)
  assert.equal(lanOnlyWithTwoUsb.exit, 0, 'a LAN-only device must not be blocked by multiple USB devices')
  assert.equal(lanOnlyWithTwoUsb.out, 'lan')
  console.log('Auto ADB preference and same-device LAN fallback: PASSED')
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await rm(dir, { recursive: true, force: true })
}
