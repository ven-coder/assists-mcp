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
  deviceSchema,
  errResult,
  okImageResult,
  resolveScope,
  scopeSchema,
} from '../utils/mcp-response.js'

const inputSchema = {
  save: z
    .boolean()
    .optional()
    .describe(
      'Save PNG on the MCP host temp dir (remote when MCP is hosted). Default: true. ' +
        'The returned image content is what the Agent should use; do not expect to Read filePath on the USER computer.',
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

export type GetScreenScreenshotArgs = {
  save?: boolean
  outputDir?: string
  scope?: NodeLookupScope
  baseUrl?: string
  device?: string
}

export function registerGetScreenScreenshot(server: McpServer): void {
  server.registerTool(
    'get_screen_screenshot',
    {
      title: 'Get Screen Screenshot',
      description:
        'Capture the current Android screen (or active window) screenshot from AssistsX. ' +
        'Returns a PNG image plus metadata (screenWidth/Height, scope, optional filePath). ' +
        'Use the returned image in the tool result. Optional filePath is on the MCP host ' +
        '(remote when hosted) — not a path on the USER computer. ' +
        'Default scope=active_window matches the node-view capture.',
      inputSchema,
    },
    async (args: GetScreenScreenshotArgs) => {
      try {
        const baseUrl = resolveBaseUrl(args.baseUrl)
        const scope = resolveScope(args.scope)
        const capture = await captureCurrentPageWithImage(baseUrl, scope, args.device)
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
