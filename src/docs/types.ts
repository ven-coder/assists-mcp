/**
 * 嵌入文档索引类型（assistsx-js-docs / assists-docs front matter）
 */

export type DocsConfig = {
  package: string
  sdkVersion: string
  sourceRepository?: string
  sourceTag?: string
  resourceScheme: string
  schemaVersion?: number
}

export type DocFrontMatter = {
  id: string
  title: string
  summary: string
  status?: string
  verified_against?: string
  tags: string[]
  related_apis: string[]
  aliases: string[]
}

export type DocEntry = DocFrontMatter & {
  /** 去掉 front matter 后的 Markdown 正文 */
  body: string
  /** 源文件相对路径（docs/ 下） */
  relativePath: string
  /** MCP Resource URI */
  uri: string
}

export type DocsIndex = {
  config: DocsConfig
  /** 按 id 索引 */
  byId: Map<string, DocEntry>
  /** 稳定顺序（文件扫描顺序） */
  entries: DocEntry[]
}
