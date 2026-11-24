import { isLocalMode } from '../config.js'
/**
 * MCP tool: search_assists_docs — 轻量检索嵌入的 assists-docs（Assists Android）语料
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ensureAuthAndSubscription } from '../auth/ensure-auth.js'
import { getAssistsDocsIndex } from '../docs/load-docs-index.js'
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
      'Optional exact match against a related_apis entry (e.g. AssistsCore, AssistsWindowManager).',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe('Max hits to return. Default: 8, max: 20.'),
}

export type SearchAssistsDocsArgs = {
  query: string
  tag?: string
  api?: string
  limit?: number
}

export function registerSearchAssistsDocs(server: McpServer): void {
  const index = getAssistsDocsIndex()
  if (!index) {
    return
  }

  server.registerTool(
    'search_assists_docs',
    {
      title: 'Search assists-docs',
      description:
        'Search the assists-docs corpus BEFORE writing or changing Assists Android (Kotlin) code. ' +
        'Use for assists-base / AssistsCore / AssistsService / AssistsWindowManager / native Step / ' +
        'MP screenshot / OpenCV / assists-web Native bridge semantics. ' +
        'Workspace signals: Gradle io.github.ven-coder:assists-*; Kotlin/Java imports com.ven.assists; ' +
        'AssistsCore.init; user asks for native automation. ' +
        'Do NOT use as the primary docs for writing assistsx-js plugin scripts — call search_assistsx_js_docs. ' +
        'When writing a JS plugin but needing Bridge injection/permission semantics, you may also search here for web.* docs (at most one extra read). ' +
        (isLocalMode() ? 'Available offline without OAuth. ' : 'Requires MCP OAuth (e.g. in Cursor / Claude Code / Codex / OpenCode) and an active subscription. ') +
        'Workflow: (1) search with a short query (optional tag/api); ' +
        '(2) resources/read only 1–3 hit uris (scheme assists-docs://); (3) then write code. ' +
        'Returns metadata only — NOT full markdown. Skip unrelated tasks. Do NOT dump the entire docs list.',
      inputSchema,
    },
    async (args: SearchAssistsDocsArgs) => {
      try {
        await ensureAuthAndSubscription()
        const hits = searchDocs(index, {
          query: args.query,
          tag: args.tag,
          api: args.api,
          limit: args.limit,
        })
        return okResult({
          corpus: 'assists',
          scheme: 'assists-docs',
          sdkVersion: index.config.sdkVersion,
          query: args.query,
          tag: args.tag ?? null,
          api: args.api ?? null,
          count: hits.length,
          hits,
          hint: 'Use resources/read with a hit.uri (assists-docs://...) to fetch the full markdown body.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
