/**
 * 常驻 daemon 的路径与默认端口。
 *
 * 登录自启时没有 Agent 进程的环境变量，所有位置都必须能从用户目录推导出来，
 * 不能用 process.cwd()（launchd / systemd 的 cwd 是 / 或 $HOME）。
 */

import { homedir } from 'node:os'
import path from 'node:path'

export function configDir(): string {
  return path.join(homedir(), '.config', 'assists-mcp')
}

export function devicesDirectory(): string {
  return path.join(configDir(), 'devices')
}

/** 记录实际监听端口、pid、版本；Agent 与手机都从这里取实际值。 */
export function registryFile(): string {
  return path.join(configDir(), 'daemon.json')
}

/** 单实例仲裁用的锁文件（与端口无关，端口可能因占用而变）。 */
export function lockFile(): string {
  return path.join(configDir(), 'daemon.lock')
}

export function daemonLogDir(): string {
  return path.join(configDir(), 'logs')
}

export function localConfigFile(): string {
  return path.join(configDir(), 'config.json')
}

export const DEFAULT_MCP_PORT = 7800
export const DEFAULT_BRIDGE_PORT = 7801
export const DEFAULT_LAN_PORT = 7802
/** 手机 / 其他电脑监听的固定 UDP 发现端口。 */
export const DISCOVERY_UDP_PORT = 39174
/** 手机 RPC 端口（手机端可改，enroll 时上报实际值）。 */
export const PHONE_RPC_PORT = 39173
/** mDNS 服务类型。 */
export const MDNS_SERVICE = 'assistsx-mcp'
/** 端口被占用时向后尝试的次数。 */
export const PORT_ATTEMPTS = 8
