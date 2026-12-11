/**
 * MCP tool: get_page_summary — 低 token 页面摘要
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  captureCurrentPage,
  resolveBaseUrl,
  type NodeLookupScope,
} from '../client/node-service.js'
import { buildPageSummary } from '../utils/node-query.js'
import {
  baseUrlSchema,
  deviceSchema,
  errResult,
  okResult,
  resolveScope,
  scopeSchema,
} from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  sampleLimit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe('Max sample texts / viewIds / clickable items. Default: 15.'),
  scope: scopeSchema,
  baseUrl: baseUrlSchema,
  device: deviceSchema,
}

export type GetPageSummaryArgs = {
  sampleLimit?: number
  scope?: NodeLookupScope
  baseUrl?: string
  device?: string
}

export function registerGetPageSummary(server: McpServer): void {
  server.registerTool(
    'get_page_summary',
    {
      title: 'Get Page Summary',
      description:
        'Return a low-token summary of the current page: packageName, screen size, node counts, ' +
        'and small samples of texts / viewIds / clickable nodes. ' +
        'Use this first to understand the screen, then find_nodes or get_subtree as needed.',
      inputSchema,
    },
    async (args: GetPageSummaryArgs) => {
      try {
        const baseUrl = resolveBaseUrl(args.baseUrl)
        const scope = resolveScope(args.scope)
        const capture = await captureCurrentPage(baseUrl, scope, args.device)
        const summary = buildPageSummary(
          capture.nodes,
          capture.screen.width,
          capture.screen.height,
          args.sampleLimit ?? 15,
        )
        return okResult(summary)
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
