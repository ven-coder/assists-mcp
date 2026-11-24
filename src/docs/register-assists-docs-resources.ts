import { isLocalMode } from '../config.js'
/**
 * 注册 assists-docs（Assists Android）MCP Resources（需登录 + 有效订阅）
 */

import {
  McpServer,
  ResourceTemplate,
} from '@modelcontextprotocol/sdk/server/mcp.js'
import { runWithAuthStore } from '../auth/auth-context.js'
import type { AuthStore } from '../auth/auth-store.js'
import { ensureAuthAndSubscription } from '../auth/ensure-auth.js'
import { getAssistsDocsIndex } from './load-docs-index.js'

export function registerAssistsDocsResources(
  server: McpServer,
  store: AuthStore,
): void {
  const index = getAssistsDocsIndex()
  if (!index) {
    return
  }

  const template = new ResourceTemplate('assists-docs://{version}/{id}', {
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
    'assists-docs',
    template,
    {
      title: 'assists-docs Documentation',
      description:
        'assists-docs corpus: Assists Android framework (Kotlin AssistsCore, windows, ' +
        'native Step, assists-web bridge semantics) at assists-docs://{sdkVersion}/{id}. ' +
        'Use when the project depends on assists-base / AssistsCore. ' +
        'Do NOT use as the primary docs for writing assistsx-js plugin scripts — ' +
        'use assistsx-js-docs / search_assistsx_js_docs instead. ' +
        (isLocalMode() ? 'Available offline without OAuth. ' : 'Requires MCP OAuth (e.g. in Cursor / Claude Code / Codex / OpenCode) and an active subscription. ') +
        'Workflow: search_assists_docs, then resources/read only 1–3 uris. ' +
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
          throw new Error(`Unknown assists-docs id: ${id}`)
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
