/**
 * MCP tool: get_screen_screenshot — 当前屏/窗口截图
 */

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  captureCurrentPageWithImage,
  resolveBaseUrl,
  type NodeLookupScope,
} from '../client/node-service.js'
import { savePngFile } from '../utils/capture-file.js'
import {
  baseUrlSchema,
  errResult,
  okImageResult,
  resolveScope,
  scopeSchema,
} from '../utils/mcp-response.js'

const inputSchema = {
  save: z
    .boolean()
    .optional()
    .describe('Save PNG to local temp dir. Default: true.'),
  outputDir: z
    .string()
    .optional()
    .describe('Directory for saved PNG. Default: OS temp / assists-mcp-captures.'),
  scope: scopeSchema,
  baseUrl: baseUrlSchema,
}

export type GetScreenScreenshotArgs = {
  save?: boolean
  outputDir?: string
  scope?: NodeLookupScope
  baseUrl?: string
}

export function registerGetScreenScreenshot(server: McpServer): void {
  server.registerTool(
    'get_screen_screenshot',
    {
      title: 'Get Screen Screenshot',
      description:
        'Capture the current Android screen (or active window) screenshot from AssistsX Node Analysis Service. ' +
        'Returns a PNG image plus metadata (screenWidth/Height, scope, optional filePath). ' +
        'Default scope=active_window matches the node-view capture.',
      inputSchema,
    },
    async (args: GetScreenScreenshotArgs) => {
      try {
        const baseUrl = resolveBaseUrl(args.baseUrl)
        const scope = resolveScope(args.scope)
        const capture = await captureCurrentPageWithImage(baseUrl, scope)
        const shouldSave = args.save !== false

        let filePath: string | undefined
        if (shouldSave) {
          filePath = await savePngFile(
            capture.image,
            `screen_${Date.now()}.png`,
            args.outputDir,
          )
        }

        return okImageResult(capture.image, {
          screenWidth: capture.screen.width,
          screenHeight: capture.screen.height,
          scope: capture.scope,
          filePath,
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
