import { createHash, randomBytes, timingSafeEqual, X509Certificate } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { homedir, hostname, networkInterfaces } from 'node:os'
import path from 'node:path'
import qrcode from 'qrcode-terminal'
import selfsigned from 'selfsigned'
import { reverseAdbPort, selectAdbDevice } from './adb-device.js'
import { registerLocalCleanup } from './local-lifecycle.js'
import { saveSelection } from './local-selection.js'
import { localPairingChanged } from './local-rpc.js'
import { retryLocalHeartbeat } from './local-heartbeat.js'

export async function pairLocalDevice(transport: 'adb' | 'lan', onReady?: (code: string) => Promise<void>): Promise<void> {
  const selected = transport === 'adb'
    ? await selectAdbDevice(process.env.ASSISTS_MCP_ADB_SERIAL?.trim() || undefined) : undefined
  const cert = selfsigned.generate([{ name: 'commonName', value: 'Assists MCP Pairing' }],
    { keySize: 2048, algorithm: 'sha256', days: 1 })
  const fingerprint = createHash('sha256').update(new X509Certificate(cert.cert).raw).digest('hex')
  const secret = randomBytes(32).toString('base64url')
  let used = false
  let resolvePair!: () => void
  let rejectPair!: (error: Error) => void
  const paired = new Promise<void>((resolve, reject) => { resolvePair = resolve; rejectPair = reject })
  const server = createServer({ key: cert.private, cert: cert.cert }, (req, res) => {
    if (used || req.method !== 'POST' || req.url !== '/pair') { res.writeHead(404).end(); return }
    let body = ''
    req.on('data', (chunk) => { body += chunk; if (body.length > 32768) req.destroy() })
    req.on('end', () => { void (async () => {
      try {
        const data = JSON.parse(body) as { secret: string; token: string; certificate: string; port: number }
        const supplied = Buffer.from(data.secret || '')
        const expected = Buffer.from(secret)
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected) ||
            typeof data.token !== 'string' || !/^[A-Za-z0-9_-]{43,}$/.test(data.token) ||
            !Number.isInteger(data.port) || data.port < 1 || data.port > 65535) throw new Error('Invalid pairing request')
        const certificate = new X509Certificate(data.certificate)
        const remote = req.socket.remoteAddress?.replace(/^::ffff:/, '')
        if (!remote) throw new Error('Missing device address')
        used = true
        const dir = path.join(homedir(), '.config', 'assists-mcp', 'devices')
        await mkdir(dir, { recursive: true, mode: 0o700 })
        const deviceId = createHash('sha256').update(certificate.raw).digest('hex')
        const file = process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim() || path.join(dir, `${deviceId}-${transport}.json`)
        const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`
        await writeFile(temp, JSON.stringify({ transport, host: transport === 'adb' ? '127.0.0.1' : remote,
          port: data.port, certificate: data.certificate,
          certificateSha256: deviceId,
          token: data.token, serial: selected?.serial }, null, 2), { mode: 0o600, flag: 'wx' })
        await rename(temp, file)
        // 显式指定配置文件时不存在"多设备选择"，也不该改写用户真实的选择记录。
        if (!process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim()) await saveSelection(deviceId)
        localPairingChanged()
        retryLocalHeartbeat()
        console.error(`Paired device ID: ${deviceId.slice(0, 12)}`)
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
        resolvePair()
      } catch { res.writeHead(400).end(); }
    })() })
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, transport === 'adb' ? '127.0.0.1' : '0.0.0.0', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Pairing server failed to start')
  let reverse: { port: number; close: () => Promise<void> } | undefined
  let unregisterReverse: (() => void) | undefined
  try {
    if (selected) {
      reverse = await reverseAdbPort(selected.serial, address.port)
      unregisterReverse = registerLocalCleanup(reverse.close)
    }
    const hosts = transport === 'adb' ? ['127.0.0.1'] : Object.values(networkInterfaces()).flatMap((list) =>
      (list ?? []).filter((item) => item.family === 'IPv4' && !item.internal).map((item) => item.address))
    if (!hosts.length) throw new Error('No local IPv4 address found for pairing.')
    const code = 'assists1:' + Buffer.from(JSON.stringify({ v: 1, hosts, port: reverse?.port ?? address.port,
      fingerprint, secret, transport, name: hostname().slice(0, 80) })).toString('base64url')
    if (onReady) await onReady(code)
    else {
      console.error('Scan this code in AssistsX local MCP settings, or enter the pairing data manually:')
      qrcode.generate(code, { small: true }, (qr) => console.error(qr))
      console.error(code)
    }
    const timeout = setTimeout(() => rejectPair(new Error('Pairing timed out.')), 300_000)
    try { await paired } finally { clearTimeout(timeout) }
    console.error('Device paired successfully.')
  } finally {
    unregisterReverse?.()
    await reverse?.close().catch(() => undefined)
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}
