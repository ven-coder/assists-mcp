/**
 * 局域网监听：只提供发现与接入，不对外暴露 MCP RPC。
 *
 * - GET  /discover：手机列出「附近电脑」用，返回实际端口 / 名称 / 版本；
 * - POST /enroll：手机点「连接」后用，把 deviceKey、证书、token 交给电脑。
 *
 * 电脑 → 手机的数据面仍然由 daemon 主动拨号，这里只负责把授权关系建起来。
 */

import { hostname, networkInterfaces } from 'node:os'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { PACKAGE_VERSION } from '../config.js'
import { enrollLanDevice, listPairedDevices } from '../client/local-devices.js'
import { localPairingChanged } from '../client/local-rpc.js'
import { retryLocalHeartbeat } from '../client/local-heartbeat.js'
import { logEvent } from '../utils/file-logger.js'
import { logLocalMcp, shortLogId } from '../utils/local-mcp-logger.js'

const MAX_BODY_BYTES = 256 * 1024

export type LanListenerOptions = {
  host: string
  port: number
  token: string
  getInfo: () => {
    mcpPort: number
    transport: string
    hosts: string[]
    computerId: string
    computerName: string
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  })
  res.end(text)
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    length += buffer.length
    if (length > MAX_BODY_BYTES) throw new Error('Request body too large')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function remoteHost(req: IncomingMessage): string {
  return (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '').replace(/^\[|\]$/g, '')
}

export async function startLanListener(options: LanListenerOptions): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    void (async () => {
      const pathname = (req.url ?? '/').split('?')[0]
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type, authorization',
        }).end()
        return
      }
      if (req.method === 'GET' && pathname === '/discover') {
        logLocalMcp('lan_discover_request', { remoteHost: remoteHost(req) })
        const info = options.getInfo()
        const devices = await listPairedDevices().catch(() => [])
        sendJson(res, 200, {
          v: 1,
          app: 'assists-mcp',
          name: info.computerName || hostname().slice(0, 80),
          computerId: info.computerId,
          version: PACKAGE_VERSION,
          pid: process.pid,
          port: options.port,
          mcpPort: info.mcpPort,
          transport: info.transport,
          hosts: info.hosts,
          devices: new Set(devices.map((entry) => entry.id)).size,
          uptimeMs: Math.round(process.uptime() * 1000),
        })
        return
      }
      if (req.method === 'POST' && pathname === '/enroll') {
        let raw: string
        try { raw = await readBody(req) } catch (error) {
          sendJson(res, 413, { ok: false, error: error instanceof Error ? error.message : 'Body too large' })
          return
        }
        const remote = remoteHost(req)
        const preview = (() => {
          try { return JSON.parse(raw) as Record<string, unknown> } catch { return {} as Record<string, unknown> }
        })()
        logLocalMcp('lan_enroll_request', {
          remoteHost: remote,
          deviceKey: typeof preview.deviceKey === 'string' ? shortLogId(preview.deviceKey) : null,
          model: typeof preview.model === 'string' ? preview.model : null,
        })
        try {
          const body = JSON.parse(raw) as Record<string, unknown>
          if (body.v !== 1) throw new Error('Unsupported enroll version')
          if (typeof body.deviceKey !== 'string' || typeof body.certificate !== 'string' ||
              typeof body.token !== 'string' || typeof body.port !== 'number') {
            throw new Error('Invalid enroll payload')
          }
          const { id } = await enrollLanDevice({
            deviceKey: body.deviceKey,
            certificate: body.certificate,
            token: body.token,
            port: body.port,
            host: remoteHost(req),
            model: typeof body.model === 'string' ? body.model.slice(0, 80) : undefined,
            name: typeof body.name === 'string' ? body.name.slice(0, 80) : undefined,
            serial: typeof body.serial === 'string' ? body.serial.slice(0, 80) : undefined,
          })
          // 新授权凭证生效：断开旧连接，下一次心跳/调用按新记录重连。
          localPairingChanged()
          retryLocalHeartbeat()
          logEvent('lan_enroll', { id: id.slice(0, 12), host: remote })
          logLocalMcp('lan_enroll_ok', {
            device: shortLogId(id),
            remoteHost: remote,
            deviceKey: typeof body.deviceKey === 'string' ? shortLogId(body.deviceKey) : null,
            model: typeof body.model === 'string' ? body.model : null,
            port: typeof body.port === 'number' ? body.port : null,
          })
          sendJson(res, 200, { ok: true, deviceId: id })
        } catch (error) {
          logLocalMcp('lan_enroll_fail', {
            remoteHost: remote,
            error: error instanceof Error ? error.message : String(error),
          })
          sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : 'Invalid request' })
        }
        return
      }
      sendJson(res, 404, { ok: false, error: 'Not found' })
    })().catch((error: unknown) => {
      logEvent('lan_listener_error', { message: error instanceof Error ? error.message : String(error) })
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'Internal error' })
      else res.destroy()
      logLocalMcp('lan_listener_request_error', { message: error instanceof Error ? error.message : String(error) })
    })
  })
  server.on('clientError', (_error, socket) => socket.destroy())

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, options.host, () => resolve())
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : options.port
  logEvent('lan_listener_start', { host: options.host, port })
  logLocalMcp('lan_listener_start', { host: options.host, port })

  return {
    port,
    close: async () => {
      logLocalMcp('lan_listener_stop', { port })
      server.closeIdleConnections()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/** 本机所有可用于对外通告的 IPv4 地址。 */
export function localIpv4Hosts(): string[] {
  const hosts: string[] = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (/^(lo|gif|stf|anpi|utun|awdl|llw|ipsec|vnic)/i.test(name)) continue
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue
      if (info.address.startsWith('169.254.') || info.address.startsWith('127.')) continue
      hosts.push(info.address)
    }
  }
  return [...new Set(hosts)]
}
