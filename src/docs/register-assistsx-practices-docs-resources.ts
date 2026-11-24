import { isLocalMode } from '../config.js'
/**
 * 注册 assistsx-practices-docs（Vue 插件最佳实践）MCP Resources（需登录 + 有效订阅）
 */

import {
  McpServer,
  ResourceTemplate,
} from '@modelcontextprotocol/sdk/server/mcp.js'
import { runWithAuthStore } from '../auth/auth-context.js'
import type { AuthStore } from '../auth/auth-store.js'
import { ensureAuthAndSubscription } from '../auth/ensure-auth.js'
import { getPracticesDocsIndex } from './load-docs-index.js'

export function registerAssistsxPracticesDocsResources(
  server: McpServer,
  store: AuthStore,
): void {
  const index = getPracticesDocsIndex()
  if (!index) {
    return
  }

  const template = new ResourceTemplate(
    'assistsx-practices-docs://{version}/{id}',
    {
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
    },
  )

  server.registerResource(
    'assistsx-practices-docs',
    template,
    {
      title: 'assistsx-practices-docs Documentation',
      description:
        'assistsx-practices-docs corpus: AssistsX Vue plugin engineering best practices ' +
        '(project layout, Controller/Queue, interceptors, Step definition patterns) at ' +
        'assistsx-practices-docs://{sdkVersion}/{id}. ' +
        'Use when scaffolding or structuring Vue/Vite AssistsX plugins (e.g. wyyq-style). ' +
        'Do NOT use as the primary AssistsX/Step API reference — use assistsx-js-docs / ' +
        'search_assistsx_js_docs. Do NOT use for Kotlin AssistsCore — use assists-docs. ' +
        (isLocalMode() ? 'Available offline without OAuth. ' : 'Requires MCP OAuth (e.g. in Cursor / Claude Code / Codex / OpenCode) and an active subscription. ') +
        'Workflow: search_assistsx_practices_docs, then resources/read only 1–3 uris. ' +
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
          throw new Error(`Unknown assistsx-practices-docs id: ${id}`)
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
