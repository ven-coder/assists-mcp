/**
 * assistsx-skills 索引类型
 */

export type SkillsConfig = {
  schemaVersion: number
  resourceScheme: string
  products: string[]
  skillsRoot: string
}

export type SkillMeta = {
  name: string
  description: string
  product: string
  /** skill://{product}/{name}/SKILL.md */
  uri: string
}

export type SkillFileEntry = {
  uri: string
  name: string
  title: string
  description: string
  mimeType: string
  body: string
  relativePath: string
}

export type SkillsIndex = {
  config: SkillsConfig
  skills: SkillMeta[]
  byUri: Map<string, SkillFileEntry>
  entries: SkillFileEntry[]
}
