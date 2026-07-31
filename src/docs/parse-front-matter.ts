/**
 * 轻量 YAML front matter 解析（仅覆盖文档仓现有字段形态）
 */

export type ParsedFrontMatter = {
  data: Record<string, unknown>
  body: string
}

function unquote(raw: string): string {
  const s = raw.trim()
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    return s.slice(1, -1)
  }
  return s
}

/**
 * 解析 Markdown 文件顶部的 --- YAML --- 块
 */
export function parseFrontMatter(source: string): ParsedFrontMatter {
  const normalized = source.replace(/^\uFEFF/, '')
  if (!normalized.startsWith('---\n') && !normalized.startsWith('---\r\n')) {
    return { data: {}, body: source }
  }

  const end = normalized.indexOf('\n---', 3)
  if (end === -1) {
    return { data: {}, body: source }
  }

  const yamlBlock = normalized.slice(4, end).replace(/\r\n/g, '\n')
  let body = normalized.slice(end + 4) // after \n---
  if (body.startsWith('\r\n')) {
    body = body.slice(2)
  } else if (body.startsWith('\n')) {
    body = body.slice(1)
  }

  const data: Record<string, unknown> = {}
  const lines = yamlBlock.split('\n')
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim() || line.trimStart().startsWith('#')) {
      i += 1
      continue
    }

    // 列表项不属于顶层 key
    if (/^\s*-\s+/.test(line)) {
      i += 1
      continue
    }

    const m = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/)
    if (!m) {
      i += 1
      continue
    }

    const key = m[1]
    const rest = m[2]

    // 数组：key: 后跟缩进的 - item
    if (rest === '') {
      const items: string[] = []
      i += 1
      while (i < lines.length) {
        const itemLine = lines[i]
        const itemMatch = itemLine.match(/^\s+-\s+(.*)$/)
        if (!itemMatch) {
          break
        }
        items.push(unquote(itemMatch[1]))
        i += 1
      }
      data[key] = items
      continue
    }

    // 折叠标量 >- / > / |- / |
    if (rest === '>-' || rest === '>' || rest === '|-' || rest === '|') {
      const chunks: string[] = []
      i += 1
      while (i < lines.length) {
        const next = lines[i]
        if (next.trim() === '') {
          chunks.push('')
          i += 1
          continue
        }
        if (!/^\s+/.test(next)) {
          break
        }
        chunks.push(next.replace(/^\s+/, ''))
        i += 1
      }
      const joined =
        rest.startsWith('>')
          ? chunks.filter((c) => c !== '').join(' ')
          : chunks.join('\n')
      data[key] = joined
      continue
    }

    data[key] = unquote(rest)
    i += 1
  }

  return { data, body }
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.filter((v): v is string => typeof v === 'string')
}
