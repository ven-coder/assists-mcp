/**
 * 轻量文档检索（子串 + AND，无外部搜索依赖）
 */

import type { DocEntry, DocsIndex } from './types.js'

export type SearchDocsOptions = {
  query: string
  tag?: string
  api?: string
  limit?: number
}

export type SearchDocsHit = {
  uri: string
  id: string
  title: string
  summary: string
  tags: string[]
  score: number
}

const DEFAULT_LIMIT = 8
const MAX_LIMIT = 20

function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
}

function fieldContains(haystack: string, token: string): boolean {
  return haystack.toLowerCase().includes(token)
}

function scoreEntry(entry: DocEntry, tokens: string[]): number | null {
  if (tokens.length === 0) {
    return null
  }

  const metaParts = [
    entry.id,
    entry.title,
    entry.summary,
    ...entry.tags,
    ...entry.aliases,
    ...entry.related_apis,
  ]
  const metaText = metaParts.join('\n')
  const bodyText = entry.body

  let score = 0
  for (const token of tokens) {
    let tokenScore = 0
    if (fieldContains(entry.id, token)) tokenScore += 12
    if (fieldContains(entry.title, token)) tokenScore += 10
    if (fieldContains(entry.summary, token)) tokenScore += 8
    if (entry.tags.some((t) => fieldContains(t, token))) tokenScore += 7
    if (entry.aliases.some((t) => fieldContains(t, token))) tokenScore += 7
    if (entry.related_apis.some((t) => fieldContains(t, token))) tokenScore += 6
    if (tokenScore === 0 && fieldContains(bodyText, token)) {
      // 仅正文命中：低分补全
      tokenScore += 2
    }
    if (tokenScore === 0 && !fieldContains(metaText, token) && !fieldContains(bodyText, token)) {
      return null
    }
    if (tokenScore === 0) {
      return null
    }
    score += tokenScore
  }
  return score
}

export function searchDocs(
  index: DocsIndex,
  options: SearchDocsOptions,
): SearchDocsHit[] {
  const tokens = tokenize(options.query)
  const limit = Math.min(
    Math.max(options.limit ?? DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  )
  const tagFilter = options.tag?.trim()
  const apiFilter = options.api?.trim()

  const hits: SearchDocsHit[] = []

  for (const entry of index.entries) {
    if (tagFilter && !entry.tags.some((t) => t === tagFilter)) {
      continue
    }
    if (apiFilter && !entry.related_apis.some((a) => a === apiFilter)) {
      continue
    }

    // 无 query token 时：仅 tag/api 过滤，按标题排序分数固定
    if (tokens.length === 0) {
      if (!tagFilter && !apiFilter) {
        continue
      }
      hits.push({
        uri: entry.uri,
        id: entry.id,
        title: entry.title,
        summary: entry.summary,
        tags: entry.tags,
        score: 1,
      })
      continue
    }

    const score = scoreEntry(entry, tokens)
    if (score == null) {
      continue
    }
    hits.push({
      uri: entry.uri,
      id: entry.id,
      title: entry.title,
      summary: entry.summary,
      tags: entry.tags,
      score,
    })
  }

  hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return hits.slice(0, limit)
}
