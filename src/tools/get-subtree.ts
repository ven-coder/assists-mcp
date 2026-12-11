/**
 * MCP tool: get_subtree — 按下标 path 或 viewId 下钻子树
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  captureCurrentPage,
  resolveBaseUrl,
  type NodeLookupScope,
} from '../client/node-service.js'
import { getSubtree } from '../utils/node-query.js'
import {
  baseUrlSchema,
  deviceSchema,
  errResult,
  modeSchema,
  okResult,
  resolveMode,
  resolveScope,
  scopeSchema,
  type ToolMode,
} from '../utils/mcp-response.js'

const inputSchema = {
  path: z
    .string()
    .optional()
    .describe(
      'Node path from find_nodes / annotate DFS, e.g. "0/2/1". Root is "0".',
    ),
  viewId: z
    .string()
    .optional()
    .describe('Exact viewId of the subtree root (first match).'),
  maxDepth: z
    .number()
    .int()
    .min(0)
    .max(20)
    .optional()
    .describe('Max depth from the subtree root. Default: 6.'),
  mode: modeSchema,
  scope: scopeSchema,
  baseUrl: baseUrlSchema,
  device: deviceSchema,
}

export type GetSubtreeArgs = {
  path?: string
  viewId?: string
  maxDepth?: number
  mode?: ToolMode
  scope?: NodeLookupScope
  baseUrl?: string
  device?: string
}

export function registerGetSubtree(server: McpServer): void {
  server.registerTool(
    'get_subtree',
    {
      title: 'Get Subtree',
      description:
        'Fetch a subtree by path (e.g. "0/1/2" from find_nodes) or exact viewId. ' +
        'Use after get_page_summary / find_nodes to inspect a screen region without the full page tree. ' +
        'Default mode=slim with maxDepth=6.',
      inputSchema,
    },
    async (args: GetSubtreeArgs) => {
      try {
        if (!args.path && !args.viewId) {
          throw new Error('Provide path or viewId')
        }

        const baseUrl = resolveBaseUrl(args.baseUrl)
        const scope = resolveScope(args.scope)
        const mode = resolveMode(args.mode)
        const capture = await captureCurrentPage(baseUrl, scope, args.device)
        const subtree = getSubtree(capture.nodes, {
          path: args.path,
          viewId: args.viewId,
          maxDepth: args.maxDepth ?? 6,
          mode,
        })

        if (!subtree) {
          throw new Error('Subtree not found for the given path/viewId')
        }

        return okResult({
          mode,
          screenWidth: capture.screen.width,
          screenHeight: capture.screen.height,
          path: subtree.path,
          nodes: subtree.nodes,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
