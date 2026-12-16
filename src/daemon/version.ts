/**
 * 轻量 semver 比较：用于判断常驻 daemon 是否需要升级。
 *
 * 只比较客户端与 daemon 的版本字符串（例如 `0.8.9` / `0.9.0-beta.1`），
 * 不引入额外依赖；无法解析的部分按 0 处理。
 */

type ParsedVersion = {
  main: number[]
  prerelease: string[]
}

function parseVersion(value: string): ParsedVersion {
  const withoutBuild = value.trim().replace(/^v/i, '').split('+')[0] ?? ''
  const [core = '', ...preParts] = withoutBuild.split('-')
  const main = core.split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : 0))
  while (main.length < 3) main.push(0)
  const prerelease = preParts.length > 0
    ? preParts.join('-').split('.').filter((part) => part.length > 0)
    : []
  return { main, prerelease }
}

function comparePrerelease(left: string[], right: string[]): number {
  if (left.length === 0 && right.length === 0) return 0
  // 正式版 > 同核心版本的预发布版。
  if (left.length === 0) return 1
  if (right.length === 0) return -1
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index++) {
    const a = left[index]
    const b = right[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric) {
      const diff = Number(a) - Number(b)
      if (diff !== 0) return diff > 0 ? 1 : -1
    } else if (aNumeric !== bNumeric) {
      return aNumeric ? -1 : 1
    } else if (a !== b) {
      return a > b ? 1 : -1
    }
  }
  return 0
}

/** 返回 -1 / 0 / 1：left < right / left == right / left > right。 */
export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left)
  const b = parseVersion(right)
  const length = Math.max(a.main.length, b.main.length)
  for (let index = 0; index < length; index++) {
    const diff = (a.main[index] ?? 0) - (b.main[index] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return comparePrerelease(a.prerelease, b.prerelease)
}

/**
 * 只有 daemon 版本严格小于客户端版本时才需要升级；
 * daemon 更新或相同时直接复用，避免 npx 与本地源码两套配置来回重启。
 */
export function shouldUpgradeDaemon(daemonVersion: string, clientVersion: string): boolean {
  return compareVersions(daemonVersion, clientVersion) < 0
}
