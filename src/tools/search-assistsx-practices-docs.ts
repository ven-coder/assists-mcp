import { isLocalMode } from '../config.js'
/**
 * MCP tool: search_assistsx_practices_docs — 检索嵌入的 Vue 插件最佳实践语料
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ensureAuthAndSubscription } from '../auth/ensure-auth.js'
import { getPracticesDocsIndex } from '../docs/load-docs-index.js'
import { searchDocs } from '../docs/search-docs.js'
import { errResult, okResult } from '../utils/mcp-response.js'

const inputSchema = {
  query: z
    .string()
    .min(1)
    .describe(
      'Search keywords (case-insensitive). Multiple tokens separated by whitespace must all match (AND).',
    ),
  tag: z
    .string()
    .optional()
    .describe('Optional exact match against a document front-matter tag.'),
  api: z
    .string()
    .optional()
    .describe(
      'Optional exact match against a related_apis entry (e.g. Step.run, Step.addInterceptor).',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe('Max hits to return. Default: 8, max: 20.'),
}

export type SearchAssistsxPracticesDocsArgs = {
  query: string
  tag?: string
  api?: string
  limit?: number
}

export function registerSearchAssistsxPracticesDocs(server: McpServer): void {
  const index = getPracticesDocsIndex()
  if (!index) {
    return
  }

  server.registerTool(
    'search_assistsx_practices_docs',
    {
      title: 'Search assistsx-practices-docs',
      description:
        'Search AssistsX Vue plugin best-practice docs BEFORE scaffolding plugin architecture ' +
        'or writing multi-page StepImpl chains. ' +
        'Use for: project layout/naming, config.json, Controller + QueueManager, Step interceptors, ' +
        'Retry, step.data routing, page-level Step split (patterns distilled from production plugins; ' +
        'step-definition examples follow xiaohongshu Step style, not a Xiaohongshu-only cookbook). ' +
        'Workspace signals: assistsx-plugin-*, create-assistsx-vue, Vue plugin under AssistsX host. ' +
        'Do NOT use as primary AssistsX/Step API docs — call search_assistsx_js_docs. ' +
        'Do NOT use for Kotlin AssistsCore — call search_assists_docs. ' +
        (isLocalMode() ? 'Available offline without OAuth. ' : 'Requires MCP OAuth (e.g. in Cursor / Claude Code / Codex / OpenCode) and an active subscription. ') +
        'Workflow: (1) search with a short query; (2) resources/read only 1–3 hit uris ' +
        '(scheme assistsx-practices-docs://); (3) then write code. ' +
        'Returns metadata only — NOT full markdown. Skip unrelated tasks.',
      inputSchema,
    },
    async (args: SearchAssistsxPracticesDocsArgs) => {
      try {
        await ensureAuthAndSubscription()
        const hits = searchDocs(index, {
          query: args.query,
          tag: args.tag,
          api: args.api,
          limit: args.limit,
        })
        return okResult({
          corpus: 'assistsx-practices',
          scheme: 'assistsx-practices-docs',
          sdkVersion: index.config.sdkVersion,
          query: args.query,
          tag: args.tag ?? null,
          api: args.api ?? null,
          count: hits.length,
          hits,
          hint: 'Use resources/read with a hit.uri (assistsx-practices-docs://...) to fetch the full markdown body.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
