/**
 * MCP tool: get_node_screenshot — 按节点 bounds 裁剪截图
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  captureCurrentPageWithImage,
  resolveBaseUrl,
  type NodeLookupScope,
} from '../client/node-service.js'
import { resolveTargetNode, savePngFile } from '../utils/capture-file.js'
import { computeNodeCropRect } from '../utils/node-crop.js'
import { cropPng } from '../utils/png-crop.js'
import {
  baseUrlSchema,
  deviceSchema,
  errResult,
  okImageResult,
  resolveScope,
  scopeSchema,
} from '../utils/mcp-response.js'

const inputSchema = {
  path: z
    .string()
    .optional()
    .describe('Node path from find_nodes, e.g. "0/2/1".'),
  viewId: z
    .string()
    .optional()
    .describe('Exact viewId of the target node (first match).'),
  text: z
    .string()
    .optional()
    .describe('Exact node text (first match). Prefer viewId/path when possible.'),
  padding: z
    .number()
    .int()
    .min(0)
    .max(200)
    .optional()
    .describe('Extra pixels around the node bounds before clamp. Default: 0.'),
  save: z
    .boolean()
    .optional()
    .describe(
      'Save cropped PNG on the MCP host temp dir (remote when MCP is hosted). Default: true. ' +
        'Use the returned image content; do not expect to Read filePath on the USER computer.',
    ),
  outputDir: z
    .string()
    .optional()
    .describe(
      'Directory on the MCP host for saved PNG. Default: MCP host OS temp / assists-mcp-captures.',
    ),
  scope: scopeSchema,
  baseUrl: baseUrlSchema,
  device: deviceSchema,
}

export type GetNodeScreenshotArgs = {
  path?: string
  viewId?: string
  text?: string
  padding?: number
  save?: boolean
  outputDir?: string
  scope?: NodeLookupScope
  baseUrl?: string
  device?: string
}

export function registerGetNodeScreenshot(server: McpServer): void {
  server.registerTool(
    'get_node_screenshot',
    {
      title: 'Get Node Screenshot',
      description:
        'Capture the current page once, locate a node by path/viewId/text, and return a PNG cropped to that node bounds. ' +
        'For scope=active_window, subtracts the root window origin because the screenshot is already window-cropped. ' +
        'Use the returned image to visually verify a selector. Optional filePath is on the MCP host ' +
        '(remote when hosted), not on the USER computer.',
      inputSchema,
    },
    async (args: GetNodeScreenshotArgs) => {
      try {
        if (!args.path?.trim() && !args.viewId?.trim() && !args.text?.trim()) {
          throw new Error('Provide path, viewId, or text')
        }

        const baseUrl = resolveBaseUrl(args.baseUrl)
        const scope = resolveScope(args.scope)
        const capture = await captureCurrentPageWithImage(baseUrl, scope, args.device)
        const target = resolveTargetNode(capture.nodes, {
          path: args.path,
          viewId: args.viewId,
          text: args.text,
        })

        const { bounds, crop: rawCrop, origin } = computeNodeCropRect(
          capture.nodes,
          target,
          scope,
          args.padding ?? 0,
        )
        const { png, crop } = cropPng(capture.image, rawCrop)

        const shouldSave = args.save !== false
        let filePath: string | undefined
        if (shouldSave) {
          filePath = await savePngFile(
            png,
            `node_${Date.now()}.png`,
            args.outputDir,
          )
        }

        return okImageResult(png, {
          path: target.path,
          viewId:
            typeof target.viewId === 'string' && target.viewId
              ? target.viewId
              : undefined,
          text:
            typeof target.text === 'string' && target.text
              ? target.text
              : undefined,
          des:
            typeof target.des === 'string' && target.des
              ? target.des
              : undefined,
          bounds,
          crop,
          origin,
          scope: capture.scope,
          screenWidth: capture.screen.width,
          screenHeight: capture.screen.height,
          filePath,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
