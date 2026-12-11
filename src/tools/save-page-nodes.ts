/**
 * MCP tool: save_page_nodes — 整树落盘，对话只回摘要与文件路径
 */

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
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
import { buildPageSummary } from '../utils/node-query.js'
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

const inputSchema = {
  mode: modeSchema,
  fields: z
    .array(fieldEnum)
    .optional()
    .describe('Only used when mode=raw. Optional fields for the saved JSON.'),
  outputDir: z
    .string()
    .optional()
    .describe(
      'Directory on the MCP host to write the JSON file (remote when MCP is hosted). ' +
        'Default: MCP host OS temp / assists-mcp-captures. ' +
        'Prefer get_page_summary / find_nodes for Agent context — the Agent on the USER computer cannot Read this remote path.',
    ),
  scope: scopeSchema,
  baseUrl: baseUrlSchema,
  device: deviceSchema,
}

export type SavePageNodesArgs = {
  mode?: ToolMode
  fields?: NodeFieldKey[]
  outputDir?: string
  scope?: NodeLookupScope
  baseUrl?: string
  device?: string
}

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
}

export function registerSavePageNodes(server: McpServer): void {
  server.registerTool(
    'save_page_nodes',
    {
      title: 'Save Page Nodes',
      description:
        'Capture the current page node tree and write it to a JSON file on the MCP host filesystem. ' +
        'When MCP is hosted remotely, filePath is on the remote server — the Agent on the USER computer cannot Read it. ' +
        'Prefer get_page_summary / find_nodes / get_subtree for automation work. ' +
        'Returns filePath + page summary (low token). Default mode=slim.',
      inputSchema,
    },
    async (args: SavePageNodesArgs) => {
      try {
        const baseUrl = resolveBaseUrl(args.baseUrl)
        const scope = resolveScope(args.scope)
        const mode = resolveMode(args.mode)
        const capture = await captureCurrentPage(baseUrl, scope, args.device)

        const nodes =
          mode === 'slim'
            ? pruneAndSlimTree(capture.nodes)
            : filterNodeTree(capture.nodes, args.fields)

        const payload = {
          mode,
          screenWidth: capture.screen.width,
          screenHeight: capture.screen.height,
          capturedAt: new Date().toISOString(),
          nodes,
        }

        const dir =
          args.outputDir?.trim() ||
          path.join(os.tmpdir(), 'assists-mcp-captures')
        await ensureDir(dir)
        const fileName = `nodes_${Date.now()}.json`
        const filePath = path.join(dir, fileName)
        await fs.writeFile(filePath, JSON.stringify(payload), 'utf8')

        const summary = buildPageSummary(
          capture.nodes,
          capture.screen.width,
          capture.screen.height,
          10,
        )

        return okResult({
          filePath,
          mode,
          screenWidth: capture.screen.width,
          screenHeight: capture.screen.height,
          summary,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
