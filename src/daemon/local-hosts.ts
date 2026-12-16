/**
 * 本机可用于对外通告的 IPv4 地址。
 *
 * 统一在这里过滤掉回环、链路本地与虚拟接口，供局域网监听、广播、mDNS、daemon 注册表复用。
 */

import { networkInterfaces } from 'node:os'

const SKIP_INTERFACE = /^(lo|gif|stf|anpi|utun|awdl|llw|ipsec|vnic)/i

/** 本机所有可用于对外通告的 IPv4 地址（按当前网络接口实时计算）。 */
export function localIpv4Hosts(): string[] {
  const hosts: string[] = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (SKIP_INTERFACE.test(name)) continue
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue
      if (info.address.startsWith('169.254.') || info.address.startsWith('127.')) continue
      hosts.push(info.address)
    }
  }
  return [...new Set(hosts)]
}
