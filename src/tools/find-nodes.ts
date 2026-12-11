/**
 * MCP tool: find_nodes — 按条件查询节点，避免回灌整树
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  captureCurrentPage,
  resolveBaseUrl,
  type NodeLookupScope,
} from '../client/node-service.js'
import { findNodes } from '../utils/node-query.js'
import {
  baseUrlSchema,
  deviceSchema,
  errResult,
  okResult,
  resolveScope,
  scopeSchema,
} from '../utils/mcp-response.js'

const inputSchema = {
  viewId: z
    .string()
    .optional()
    .describe('Match viewId (resource id). Use with match=contains|equals.'),
  text: z.string().optional().describe('Match node text.'),
  des: z.string().optional().describe('Match content description (des).'),
  className: z
    .string()
    .optional()
    .describe('Match className, e.g. android.widget.TextView.'),
  match: z
    .enum(['contains', 'equals'])
    .optional()
    .describe('String match mode. Default: contains (case-insensitive).'),
  clickableOnly: z
    .boolean()
    .optional()
    .describe('If true, only return clickable nodes.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Max matches to return. Default: 30.'),
  scope: scopeSchema,
  baseUrl: baseUrlSchema,
  device: deviceSchema,
}

export type FindNodesArgs = {
  viewId?: string
  text?: string
  des?: string
  className?: string
  match?: 'contains' | 'equals'
  clickableOnly?: boolean
  limit?: number
  scope?: NodeLookupScope
  baseUrl?: string
  device?: string
}

export function registerFindNodes(server: McpServer): void {
  server.registerTool(
    'find_nodes',
    {
      title: 'Find Nodes',
      description:
        'Query current page nodes by viewId/text/des/className without returning the full tree. ' +
        'Best for writing assistsx-js findById/findByTags selectors. ' +
        'At least one of viewId, text, des, className, or clickableOnly must be provided. ' +
        'Returns path, identity fields, and center coordinates.',
      inputSchema,
    },
    async (args: FindNodesArgs) => {
      try {
        const hasCriterion =
          args.viewId != null ||
          args.text != null ||
          args.des != null ||
          args.className != null ||
          args.clickableOnly === true
        if (!hasCriterion) {
          throw new Error(
            'Provide at least one of: viewId, text, des, className, clickableOnly',
          )
        }

        const baseUrl = resolveBaseUrl(args.baseUrl)
        const scope = resolveScope(args.scope)
        const capture = await captureCurrentPage(baseUrl, scope, args.device)
        const matches = findNodes(capture.nodes, {
          viewId: args.viewId,
          text: args.text,
          des: args.des,
          className: args.className,
          match: args.match ?? 'contains',
          clickableOnly: args.clickableOnly,
          limit: args.limit ?? 30,
        })

        return okResult({
          screenWidth: capture.screen.width,
          screenHeight: capture.screen.height,
          count: matches.length,
          matches,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
