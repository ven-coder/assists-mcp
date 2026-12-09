/**
 * 局域网设备重发现：手机换网后地址会变化，这里按端口 + 配对时固定的证书指纹查找已配对设备。
 * 先用毫秒级 TCP 探测缩小范围，只对开着端口的主机做 TLS 握手并比对指纹。
 * 不依赖 mDNS / 组播，路由器开了 AP 隔离也能用；身份由配对时钉死的证书决定。
 */
import { createHash } from 'node:crypto'
import { connect as connectTcp } from 'node:net'
import { networkInterfaces } from 'node:os'
import { connect as connectTls } from 'node:tls'

/** 手机在后台被系统冻结时首次响应实测 20~60 秒，TLS 这一步必须给足时间。 */
const TLS_TIMEOUT_MS = 60_000
const TCP_TIMEOUT_MS = 400
const CONCURRENCY = 64
const MAX_HOSTS = 4096
/** 跳过回环、隧道、虚拟网卡；bridge / en 之类的真实局域网接口要保留。 */
const SKIP_INTERFACE = /^(lo|gif|stf|anpi|utun|awdl|llw|ipsec|vnic)/i

/** 每个本机 IPv4 只扫它所在的 /24：更大的网段拆成多个 /24 会显著放大探测成本。 */
function scanSubnets(): string[] {
  const subnets = new Set<string>()
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (SKIP_INTERFACE.test(name)) continue
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue
      if (info.address.startsWith('169.254.') || info.address.startsWith('127.')) continue
      const [first, second, third] = info.address.split('.')
      subnets.add(`${first}.${second}.${third}`)
    }
  }
  return [...subnets]
}

function scanHosts(): string[] {
  const hosts: string[] = []
  for (const subnet of scanSubnets()) {
    for (let index = 1; index < 255; index++) hosts.push(`${subnet}.${index}`)
  }
  return hosts.slice(0, MAX_HOSTS)
}

function probePort(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connectTcp({ host, port })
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

function probeFingerprint(host: string, port: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    const socket = connectTls({ host, port, rejectUnauthorized: false })
    let settled = false
    const finish = (fingerprint?: string): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(fingerprint)
    }
    socket.setTimeout(TLS_TIMEOUT_MS, () => finish())
    socket.once('secureConnect', () => {
      const certificate = socket.getPeerCertificate()
      finish(certificate.raw ? createHash('sha256').update(certificate.raw).digest('hex') : undefined)
    })
    socket.once('error', () => finish())
  })
}

async function runConcurrent<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let index = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => (async () => {
    while (index < items.length) await run(items[index++]!)
  })())
  await Promise.all(workers)
}

/** 返回证书指纹与配对记录一致的局域网地址；找不到时返回 undefined。 */
export async function discoverLanHost(port: number, certificateSha256: string): Promise<string | undefined> {
  const pinned = certificateSha256.toLowerCase()
  const candidates: string[] = []
  await runConcurrent(scanHosts(), CONCURRENCY, async (host) => {
    if (await probePort(host, port)) candidates.push(host)
  })
  for (const host of candidates.slice(0, 8)) {
    if ((await probeFingerprint(host, port))?.toLowerCase() === pinned) return host
  }
  return undefined
}
