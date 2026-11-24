import { isLocalMode } from '../config.js'
/**
 * 注册 assistsx-js-docs 文档 MCP Resources（需登录 + 有效订阅）
 */

import {
  McpServer,
  ResourceTemplate,
} from '@modelcontextprotocol/sdk/server/mcp.js'
import { runWithAuthStore } from '../auth/auth-context.js'
import type { AuthStore } from '../auth/auth-store.js'
import { ensureAuthAndSubscription } from '../auth/ensure-auth.js'
import { getDocsIndex } from './load-docs-index.js'

export function registerDocsResources(
  server: McpServer,
  store: AuthStore,
): void {
  const index = getDocsIndex()
  if (!index) {
    return
  }

  const template = new ResourceTemplate('assistsx-js-docs://{version}/{id}', {
    list: async () =>
      runWithAuthStore(store, async () => {
        await ensureAuthAndSubscription()
        return {
          resources: index.entries.map((entry) => ({
            uri: entry.uri,
            name: entry.id,
            title: entry.title,
            description: entry.summary,
            mimeType: 'text/markdown',
          })),
        }
      }),
  })

  server.registerResource(
    'assistsx-js-docs',
    template,
    {
      title: 'assistsx-js-docs Documentation',
      description:
        'assistsx-js-docs corpus: JavaScript SDK docs for AssistsX Web plugins ' +
        '(assistsx-js-docs://{sdkVersion}/{id}). ' +
        'Use when the project depends on assistsx-js / create-assistsx-vue. ' +
        'Do NOT use for pure Kotlin AssistsCore apps — use assists-docs / search_assists_docs instead. ' +
        (isLocalMode() ? 'Available offline without OAuth. ' : 'Requires MCP OAuth (e.g. in Cursor / Claude Code / Codex / OpenCode) and an active subscription. ') +
        'Workflow: search_assistsx_js_docs, then resources/read only 1–3 uris. ' +
        'Do not read the entire corpus.',
      mimeType: 'text/markdown',
    },
    async (uri, variables) =>
      runWithAuthStore(store, async () => {
        await ensureAuthAndSubscription()
        const id = String(variables.id ?? '').trim()
        if (!id) {
          throw new Error(`Invalid docs resource URI: ${uri.href}`)
        }
        const entry = index.byId.get(id)
        if (!entry) {
          throw new Error(`Unknown assistsx-js-docs id: ${id}`)
        }
        return {
          contents: [
            {
              uri: entry.uri,
              mimeType: 'text/markdown',
              text: entry.body,
            },
          ],
        }
      }),
  )
}
