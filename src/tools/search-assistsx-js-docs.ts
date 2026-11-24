import { isLocalMode } from '../config.js'
/**
 * MCP tool: search_assistsx_js_docs — 轻量检索嵌入的 assistsx-js-docs 语料
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ensureAuthAndSubscription } from '../auth/ensure-auth.js'
import { getDocsIndex } from '../docs/load-docs-index.js'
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
      'Optional exact match against a related_apis entry (e.g. AssistsX, Step, Node).',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe('Max hits to return. Default: 8, max: 20.'),
}

export type SearchAssistsxJsDocsArgs = {
  query: string
  tag?: string
  api?: string
  limit?: number
}

export function registerSearchAssistsxJsDocs(server: McpServer): void {
  const index = getDocsIndex()
  if (!index) {
    return
  }

  server.registerTool(
    'search_assistsx_js_docs',
    {
      title: 'Search assistsx-js-docs',
      description:
        'Search the assistsx-js-docs corpus BEFORE writing or changing assistsx-js plugin code. ' +
        'Use ONLY for AssistsX Web plugins / assistsx-js SDK (not pure Kotlin AssistsCore apps). ' +
        'Workspace signals: package.json dependency "assistsx-js"; import from "assistsx-js"; ' +
        'create-assistsx-vue; assistsx_plugin_config.json; Vue/Vite plugin projects. ' +
        'API triggers: AssistsX, AssistsXAsync, JS Step.run/next/repeat, findById, findByTags, float.open. ' +
        'Do NOT use for AssistsCore / assists-base / AssistsWindowManager Kotlin — call search_assists_docs instead. ' +
        (isLocalMode() ? 'Available offline without OAuth. ' : 'Requires MCP OAuth (e.g. in Cursor / Claude Code / Codex / OpenCode) and an active subscription. ') +
        'Workflow: (1) search with a short query (optional tag/api); ' +
        '(2) resources/read only 1–3 hit uris (scheme assistsx-js-docs://); (3) then write code. ' +
        'Returns metadata only — NOT full markdown. Skip unrelated tasks. Do NOT dump the entire docs list.',
      inputSchema,
    },
    async (args: SearchAssistsxJsDocsArgs) => {
      try {
        await ensureAuthAndSubscription()
        const hits = searchDocs(index, {
          query: args.query,
          tag: args.tag,
          api: args.api,
          limit: args.limit,
        })
        return okResult({
          corpus: 'assistsx-js',
          scheme: 'assistsx-js-docs',
          sdkVersion: index.config.sdkVersion,
          query: args.query,
          tag: args.tag ?? null,
          api: args.api ?? null,
          count: hits.length,
          hits,
          hint: 'Use resources/read with a hit.uri (assistsx-js-docs://...) to fetch the full markdown body.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
