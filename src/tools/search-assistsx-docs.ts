/**
 * MCP tool: search_assistsx_docs — 轻量检索嵌入的 assistsx-js 文档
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

export type SearchAssistsxDocsArgs = {
  query: string
  tag?: string
  api?: string
  limit?: number
}

export function registerSearchAssistsxDocs(server: McpServer): void {
  const index = getDocsIndex()
  if (!index) {
    return
  }

  server.registerTool(
    'search_assistsx_docs',
    {
      title: 'Search assistsx-js Docs',
      description:
        'Use this BEFORE writing or changing assistsx-js automation code. ' +
        'Soft triggers (user words or workspace signals): AIS, Assists, AssistsX, assistsx-js, ' +
        '设备/device, 节点/node, 控件, 选择器, Step, screenshot/截图, findById, findByTags, ' +
        'gesture/手势, 插件/plugin, create-assistsx-vue; or package.json / imports of "assistsx-js". ' +
        'Also for Step.run/next/repeat, selectors, screen capture API questions. ' +
        'Requires auth_login and an active subscription (same as device relay). ' +
        'Workflow: (1) search with a short query (optional tag/api); ' +
        '(2) resources/read only 1–3 hit uris; (3) then write code. ' +
        'Returns metadata only — NOT full markdown. ' +
        'Skip unrelated tasks. Do NOT dump the entire docs list.',
      inputSchema,
    },
    async (args: SearchAssistsxDocsArgs) => {
      try {
        await ensureAuthAndSubscription()
        const hits = searchDocs(index, {
          query: args.query,
          tag: args.tag,
          api: args.api,
          limit: args.limit,
        })
        return okResult({
          sdkVersion: index.config.sdkVersion,
          query: args.query,
          tag: args.tag ?? null,
          api: args.api ?? null,
          count: hits.length,
          hits,
          hint: 'Use resources/read with a hit.uri to fetch the full markdown body.',
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
