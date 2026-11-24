/**
 * 加载嵌入文档索引（assistsx-js-docs / assists-docs，启动时各缓存一次）
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  getEmbeddedAssistsDocsRoot,
  getEmbeddedDocsRoot,
  getEmbeddedPracticesDocsRoot,
} from '../config.js'
import {
  asString,
  asStringArray,
  parseFrontMatter,
} from './parse-front-matter.js'
import type { DocEntry, DocsConfig, DocsIndex } from './types.js'

let cachedJs: DocsIndex | null | undefined
let cachedAssists: DocsIndex | null | undefined
let cachedPractices: DocsIndex | null | undefined

function isDocsConfig(raw: unknown): raw is DocsConfig {
  if (!raw || typeof raw !== 'object') {
    return false
  }
  const o = raw as Record<string, unknown>
  return (
    typeof o.sdkVersion === 'string' &&
    typeof o.resourceScheme === 'string' &&
    o.sdkVersion.length > 0 &&
    o.resourceScheme.length > 0
  )
}

function walkMarkdownFiles(dir: string): string[] {
  const out: string[] = []
  if (!fs.existsSync(dir)) {
    return out
  }
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()!
    const names = fs.readdirSync(current)
    for (const name of names) {
      const full = path.join(current, name)
      const st = fs.statSync(full)
      if (st.isDirectory()) {
        stack.push(full)
      } else if (st.isFile() && name.endsWith('.md')) {
        out.push(full)
      }
    }
  }
  out.sort((a, b) => a.localeCompare(b))
  return out
}

function buildUri(scheme: string, version: string, id: string): string {
  return `${scheme}://${version}/${id}`
}

/**
 * 从 docsRoot 构建索引；目录无效时返回 null
 */
export function loadDocsIndexFromRoot(docsRoot: string): DocsIndex | null {
  const configPath = path.join(docsRoot, 'docs.config.json')
  const docsDir = path.join(docsRoot, 'docs')

  if (!fs.existsSync(configPath) || !fs.existsSync(docsDir)) {
    return null
  }

  let configRaw: unknown
  try {
    configRaw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  } catch (err) {
    console.warn(
      `[assists-mcp] Failed to parse docs.config.json: ${err instanceof Error ? err.message : String(err)}`,
    )
    return null
  }

  if (!isDocsConfig(configRaw)) {
    console.warn(
      '[assists-mcp] docs.config.json missing sdkVersion or resourceScheme',
    )
    return null
  }

  const files = walkMarkdownFiles(docsDir)
  if (files.length === 0) {
    return null
  }

  const byId = new Map<string, DocEntry>()
  const entries: DocEntry[] = []

  for (const filePath of files) {
    const source = fs.readFileSync(filePath, 'utf8')
    const { data, body } = parseFrontMatter(source)
    const id = asString(data.id).trim()
    if (!id) {
      console.warn(
        `[assists-mcp] Skip doc without id: ${path.relative(docsRoot, filePath)}`,
      )
      continue
    }
    if (byId.has(id)) {
      console.warn(
        `[assists-mcp] Duplicate doc id "${id}", keeping first occurrence`,
      )
      continue
    }

    const entry: DocEntry = {
      id,
      title: asString(data.title, id),
      summary: asString(data.summary),
      status: asString(data.status) || undefined,
      verified_against: asString(data.verified_against) || undefined,
      tags: asStringArray(data.tags),
      related_apis: asStringArray(data.related_apis),
      aliases: asStringArray(data.aliases),
      body: body.replace(/^\uFEFF/, ''),
      relativePath: path.relative(docsDir, filePath).split(path.sep).join('/'),
      uri: buildUri(configRaw.resourceScheme, configRaw.sdkVersion, id),
    }
    byId.set(id, entry)
    entries.push(entry)
  }

  if (entries.length === 0) {
    return null
  }

  return { config: configRaw, byId, entries }
}

/**
 * assistsx-js-docs 语料索引
 */
export function getDocsIndex(): DocsIndex | null {
  if (cachedJs !== undefined) {
    return cachedJs
  }

  const root = getEmbeddedDocsRoot()
  const index = loadDocsIndexFromRoot(root)
  cachedJs = index

  if (!index) {
    console.warn(
      `[assists-mcp] No assistsx-js-docs at ${root}; JS docs resources/search disabled. Run: npm run docs:sync`,
    )
  } else {
    console.error(
      `[assists-mcp] Loaded ${index.entries.length} assistsx-js-docs (sdk ${index.config.sdkVersion}, scheme ${index.config.resourceScheme}) from ${root}`,
    )
  }

  return index
}

/**
 * assists-docs（Assists Android）语料索引
 */
export function getAssistsDocsIndex(): DocsIndex | null {
  if (cachedAssists !== undefined) {
    return cachedAssists
  }

  const root = getEmbeddedAssistsDocsRoot()
  const index = loadDocsIndexFromRoot(root)
  cachedAssists = index

  if (!index) {
    console.warn(
      `[assists-mcp] No assists-docs at ${root}; Assists docs resources/search disabled. Run: npm run docs:sync`,
    )
  } else {
    console.error(
      `[assists-mcp] Loaded ${index.entries.length} assists-docs (sdk ${index.config.sdkVersion}, scheme ${index.config.resourceScheme}) from ${root}`,
    )
  }

  return index
}

/**
 * assistsx-practices-docs（Vue 插件最佳实践）语料索引
 */
export function getPracticesDocsIndex(): DocsIndex | null {
  if (cachedPractices !== undefined) {
    return cachedPractices
  }

  const root = getEmbeddedPracticesDocsRoot()
  const index = loadDocsIndexFromRoot(root)
  cachedPractices = index

  if (!index) {
    console.warn(
      `[assists-mcp] No assistsx-practices-docs at ${root}; practices docs resources/search disabled. Run: npm run docs:sync`,
    )
  } else {
    console.error(
      `[assists-mcp] Loaded ${index.entries.length} assistsx-practices-docs (sdk ${index.config.sdkVersion}, scheme ${index.config.resourceScheme}) from ${root}`,
    )
  }

  return index
}

/** 测试用：清空三套缓存 */
export function resetDocsIndexCache(): void {
  cachedJs = undefined
  cachedAssists = undefined
  cachedPractices = undefined
}
