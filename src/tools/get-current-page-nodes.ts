/**
 * MCP tool: get_current_page_nodes
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  captureCurrentPage,
  resolveBaseUrl,
  type NodeLookupScope,
} from '../client/node-service.js'
import {
  filterNodeTree,
  type NodeFieldKey,
} from '../utils/node-fields.js'
import { pruneAndSlimTree } from '../utils/node-slim.js'
import {
  baseUrlSchema,
  deviceSchema,
  errResult,
  fieldEnum,
  modeSchema,
  okResult,
  resolveMode,
  resolveScope,
  scopeSchema,
  type ToolMode,
} from '../utils/mcp-response.js'
import { z } from 'zod'

const inputSchema = {
  mode: modeSchema,
  fields: z
    .array(fieldEnum)
    .optional()
    .describe(
      'Only used when mode=raw. Optional node fields to keep. ' +
        'Include "children" to keep the nested tree.',
    ),
  scope: scopeSchema,
  baseUrl: baseUrlSchema,
  device: deviceSchema,
}

export type GetCurrentPageNodesArgs = {
  mode?: ToolMode
  fields?: NodeFieldKey[]
  scope?: NodeLookupScope
  baseUrl?: string
  device?: string
}

export function registerGetCurrentPageNodes(server: McpServer): void {
  server.registerTool(
    'get_current_page_nodes',
    {
      title: 'Get Current Page Nodes',
      description:
        'Fetch the current Android page accessibility node tree from AssistsX Node Analysis Service. ' +
        'Default mode=slim prunes empty nodes and returns compact fields for automation ' +
        '(preferred for MCP client agents + assistsx-js). Use mode=raw only when full fields are required. ' +
        'Always includes screenWidth and screenHeight. Prefer find_nodes / get_page_summary for smaller context.',
      inputSchema,
    },
    async (args: GetCurrentPageNodesArgs) => {
      try {
        const baseUrl = resolveBaseUrl(args.baseUrl)
        const scope = resolveScope(args.scope)
        const mode = resolveMode(args.mode)
        const capture = await captureCurrentPage(baseUrl, scope, args.device)

        const nodes =
          mode === 'slim'
            ? pruneAndSlimTree(capture.nodes)
            : filterNodeTree(capture.nodes, args.fields)

        return okResult({
          mode,
          screenWidth: capture.screen.width,
          screenHeight: capture.screen.height,
          nodes,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
