/**
 * 加载嵌入的 assistsx-skills 索引（启动时缓存一次）
 */

import fs from 'node:fs'
import path from 'node:path'
import { getEmbeddedSkillsRoot } from '../config.js'
import { parseFrontMatter, asString } from '../docs/parse-front-matter.js'
import type {
  SkillFileEntry,
  SkillMeta,
  SkillsConfig,
  SkillsIndex,
} from './types.js'

let cached: SkillsIndex | null | undefined

function isSkillsConfig(raw: unknown): raw is SkillsConfig {
  if (!raw || typeof raw !== 'object') {
    return false
  }
  const o = raw as Record<string, unknown>
  return (
    typeof o.resourceScheme === 'string' &&
    o.resourceScheme.length > 0 &&
    Array.isArray(o.products) &&
    typeof o.skillsRoot === 'string'
  )
}

function walkFiles(dir: string): string[] {
  const out: string[] = []
  if (!fs.existsSync(dir)) {
    return out
  }
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()!
    for (const name of fs.readdirSync(current)) {
      const full = path.join(current, name)
      const st = fs.statSync(full)
      if (st.isDirectory()) {
        stack.push(full)
      } else if (st.isFile()) {
        out.push(full)
      }
    }
  }
  out.sort((a, b) => a.localeCompare(b))
  return out
}

function buildSkillUri(
  product: string,
  skillName: string,
  relativeInsideSkill: string,
): string {
  const rel = relativeInsideSkill.split(path.sep).join('/')
  return `skill://${product}/${skillName}/${rel}`
}

/**
 * 从 skillsRoot 构建索引；目录无效时返回 null
 */
export function loadSkillsIndexFromRoot(skillsRoot: string): SkillsIndex | null {
  const configPath = path.join(skillsRoot, 'skills.config.json')
  if (!fs.existsSync(configPath)) {
    return null
  }

  let configRaw: unknown
  try {
    configRaw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  } catch (err) {
    console.warn(
      `[assists-mcp] Failed to parse skills.config.json: ${err instanceof Error ? err.message : String(err)}`,
    )
    return null
  }

  if (!isSkillsConfig(configRaw)) {
    console.warn(
      '[assists-mcp] skills.config.json missing resourceScheme / products / skillsRoot',
    )
    return null
  }

  const skillsDir = path.join(skillsRoot, configRaw.skillsRoot || 'skills')
  if (!fs.existsSync(skillsDir)) {
    return null
  }

  const byUri = new Map<string, SkillFileEntry>()
  const entries: SkillFileEntry[] = []
  const skills: SkillMeta[] = []

  for (const product of configRaw.products) {
    const productDir = path.join(skillsDir, product)
    if (!fs.existsSync(productDir) || !fs.statSync(productDir).isDirectory()) {
      continue
    }

    for (const skillName of fs.readdirSync(productDir).sort()) {
      const skillDir = path.join(productDir, skillName)
      if (!fs.statSync(skillDir).isDirectory()) {
        continue
      }
      const skillMdPath = path.join(skillDir, 'SKILL.md')
      if (!fs.existsSync(skillMdPath)) {
        console.warn(
          `[assists-mcp] Skip skill without SKILL.md: ${product}/${skillName}`,
        )
        continue
      }

      const skillSource = fs.readFileSync(skillMdPath, 'utf8')
      const { data, body } = parseFrontMatter(skillSource)
      const name = asString(data.name, skillName).trim() || skillName
      const description = asString(data.description).trim()
      const skillUri = buildSkillUri(product, skillName, 'SKILL.md')

      skills.push({
        name,
        description,
        product,
        uri: skillUri,
      })

      const skillMdEntry: SkillFileEntry = {
        uri: skillUri,
        name: `${product}/${skillName}/SKILL.md`,
        title: name,
        description: description || `Skill ${name}`,
        mimeType: 'text/markdown',
        body: body.replace(/^\uFEFF/, ''),
        relativePath: path
          .relative(skillsDir, skillMdPath)
          .split(path.sep)
          .join('/'),
      }
      byUri.set(skillUri, skillMdEntry)
      entries.push(skillMdEntry)

      // references / examples 等附属 md
      for (const filePath of walkFiles(skillDir)) {
        if (filePath === skillMdPath) {
          continue
        }
        if (!filePath.endsWith('.md')) {
          continue
        }
        const relInside = path.relative(skillDir, filePath)
        const uri = buildSkillUri(product, skillName, relInside)
        const text = fs.readFileSync(filePath, 'utf8')
        const parsed = parseFrontMatter(text)
        const entry: SkillFileEntry = {
          uri,
          name: `${product}/${skillName}/${relInside.split(path.sep).join('/')}`,
          title: path.basename(filePath, '.md'),
          description: asString(parsed.data.summary) || path.basename(filePath),
          mimeType: 'text/markdown',
          body: (parsed.body || text).replace(/^\uFEFF/, ''),
          relativePath: path
            .relative(skillsDir, filePath)
            .split(path.sep)
            .join('/'),
        }
        byUri.set(uri, entry)
        entries.push(entry)
      }
    }
  }

  if (skills.length === 0) {
    return null
  }

  return { config: configRaw, skills, byUri, entries }
}

/**
 * assistsx-skills 索引
 */
export function getSkillsIndex(): SkillsIndex | null {
  if (cached !== undefined) {
    return cached
  }

  const root = getEmbeddedSkillsRoot()
  const index = loadSkillsIndexFromRoot(root)
  cached = index

  if (!index) {
    console.warn(
      `[assists-mcp] No assistsx-skills at ${root}; skill:// resources disabled. Run: npm run skills:sync (or docs:sync)`,
    )
  } else {
    console.error(
      `[assists-mcp] Loaded ${index.skills.length} skill(s), ${index.entries.length} file(s) from ${root}`,
    )
  }

  return index
}

/** 测试用：清空缓存 */
export function resetSkillsIndexCache(): void {
  cached = undefined
}

/** 生成 skill://index.json 正文 */
export function buildSkillsIndexJson(index: SkillsIndex): string {
  return JSON.stringify(
    {
      schemaVersion: index.config.schemaVersion,
      resourceScheme: index.config.resourceScheme,
      skills: index.skills.map((s) => ({
        name: s.name,
        product: s.product,
        description: s.description,
        uri: s.uri,
      })),
    },
    null,
    2,
  )
}
