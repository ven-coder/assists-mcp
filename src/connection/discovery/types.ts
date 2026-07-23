/**
 * 设备发现 Provider 接口
 */

import type { DeviceInfo } from '../types.js'

export interface DiscoveryProvider {
  readonly name: 'mdns' | 'http'
  discover(signal?: AbortSignal): Promise<DeviceInfo[]>
}
