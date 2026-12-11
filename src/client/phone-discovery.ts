/**
 * 电脑侧发现附近的手机：扫本机所在 /24 的 RPC 端口，读取手机的 /discover 信息。
 *
 * 只用于 Agent 侧提示「附近有哪台手机」，真正的授权入口在手机端（点连接 → POST /enroll）。
 * 因此这里不需要固定端口假设之外的任何信任：证书指纹仅用于展示，配对以手机主动 enroll 为准。
 */

import { createHash } from 'node:crypto'
import { connect } from 'node:net'
import { request as httpsRequest } from 'node:https'
import { networkInterfaces } from 'node:os'
import { PHONE_RPC_PORT } from '../daemon/paths.js'

const TCP_TIMEOUT_MS = 250
const HTTP_TIMEOUT_MS = 2_500
const CONCURRENCY = 64
const MAX_HOSTS = 4096
const SKIP_INTERFACE = /^(lo|gif|stf|anpi|utun|awdl|llw|ipsec|vnic)/i

export type DiscoveredPhone = {
  host: string
  port: number
  certSha256: string
  model: string | null
  name: string | null
  deviceKey: string | null
  rpcPort: number
  appVersion: string | null
}

function scanHosts(): string[] {
  const hosts: string[] = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (SKIP_INTERFACE.test(name)) continue
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue
      if (info.address.startsWith('169.254.') || info.address.startsWith('127.')) continue
      const [a, b, c] = info.address.split('.')
      for (let index = 1; index < 255; index++) hosts.push(`${a}.${b}.${c}.${index}`)
    }
  }
  return hosts.slice(0, MAX_HOSTS)
}

function probe(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    let settled = false
    const finish = (open: boolean): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(TCP_TIMEOUT_MS, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

export type DiscoverInfo = {
  model?: unknown
  name?: unknown
  deviceKey?: unknown
  port?: unknown
  version?: unknown
}

export type PhoneIdentity = {
  certificatePem?: string
  certSha256?: string
  info?: DiscoverInfo
}

function fetchDiscover(host: string, port: number): Promise<{
  certSha256?: string
  certificatePem?: string
  info?: DiscoverInfo
}> {
  return new Promise((resolve) => {
    const req = httpsRequest({
      host, port, path: '/discover', method: 'GET', rejectUnauthorized: false, timeout: HTTP_TIMEOUT_MS,
    }, (response) => {
      // socket 在 'end' 时可能已被销毁，证书必须在响应回调里立刻取。
      const peer = (response.socket as import('node:tls').TLSSocket | null)?.getPeerCertificate?.()
      const certSha256 = peer?.raw ? createHash('sha256').update(peer.raw).digest('hex') : undefined
      const certificatePem = peer?.raw
        ? `-----BEGIN CERTIFICATE-----\n${peer.raw.toString('base64').replace(/(.{64})/g, '$1\n').trim()}\n-----END CERTIFICATE-----\n`
        : undefined
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => { if (body.length < 64 * 1024) body += chunk })
      response.on('end', () => {
        let info: DiscoverInfo | undefined
        if ((response.statusCode ?? 0) === 200) {
          try { info = JSON.parse(body) as DiscoverInfo } catch { info = undefined }
        }
        resolve({ certSha256, certificatePem, info })
        req.destroy()
      })
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve({}))
    req.end()
  })
}

/** 读取手机身份（证书 PEM + 指纹 + /discover 信息），ADB 自动接入用。 */
export async function fetchPhoneIdentity(host: string, port: number): Promise<{
  certificatePem?: string
  certSha256?: string
  info?: DiscoverInfo
}> {
  return fetchDiscover(host, port)
}

async function runConcurrent<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let index = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) await run(items[index++]!)
  }))
}

/** 返回扫描到的手机；手机在后台被冻结时可能只能看到端口，拿不到 /discover 信息。 */
export async function discoverPhones(port = PHONE_RPC_PORT): Promise<DiscoveredPhone[]> {
  const candidates: string[] = []
  await runConcurrent(scanHosts(), CONCURRENCY, async (host) => {
    if (await probe(host, port)) candidates.push(host)
  })
  const phones: DiscoveredPhone[] = []
  for (const host of candidates.slice(0, 16)) {
    const { certSha256, info } = await fetchDiscover(host, port)
    if (!certSha256) continue
    phones.push({
      host,
      port,
      certSha256,
      model: typeof info?.model === 'string' ? info.model : null,
      name: typeof info?.name === 'string' ? info.name : null,
      deviceKey: typeof info?.deviceKey === 'string' ? info.deviceKey : null,
      rpcPort: typeof info?.port === 'number' ? info.port : port,
      appVersion: typeof info?.version === 'string' ? info.version : null,
    })
  }
  return phones
}
