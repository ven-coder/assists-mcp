import { isLocalMode } from '../config.js'
/**
 * 注册 assistsx-skills MCP Resources（skill://…，需登录 + 有效订阅）
 */

import {
  McpServer,
  ResourceTemplate,
} from '@modelcontextprotocol/sdk/server/mcp.js'
import { runWithAuthStore } from '../auth/auth-context.js'
import type { AuthStore } from '../auth/auth-store.js'
import { ensureAuthAndSubscription } from '../auth/ensure-auth.js'
import {
  buildSkillsIndexJson,
  getSkillsIndex,
} from './load-skills-index.js'

const INDEX_URI = 'skill://index.json'

export function registerSkillsResources(
  server: McpServer,
  store: AuthStore,
): void {
  const index = getSkillsIndex()
  if (!index) {
    return
  }

  // skill://index.json
  server.registerResource(
    'assistsx-skills-index',
    INDEX_URI,
    {
      title: 'AssistsX Skills Index',
      description:
        'JSON index of AssistsX Agent Skills (skill://). ' +
        'List name/description/uri; then resources/read a skill://…/SKILL.md. ' +
        (isLocalMode() ? 'Available offline without OAuth.' : 'Requires MCP OAuth and an active subscription.'),
      mimeType: 'application/json',
    },
    async (uri) =>
      runWithAuthStore(store, async () => {
        await ensureAuthAndSubscription()
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: buildSkillsIndexJson(index),
            },
          ],
        }
      }),
  )

  // skill://{product}/{skillName}/{+path}
  const template = new ResourceTemplate('skill://{product}/{skillName}/{+path}', {
    list: async () =>
      runWithAuthStore(store, async () => {
        await ensureAuthAndSubscription()
        return {
          resources: [
            {
              uri: INDEX_URI,
              name: 'index.json',
              title: 'AssistsX Skills Index',
              description: 'Catalog of skill:// URIs',
              mimeType: 'application/json',
            },
            ...index.entries.map((entry) => ({
              uri: entry.uri,
              name: entry.name,
              title: entry.title,
              description: entry.description,
              mimeType: entry.mimeType,
            })),
          ],
        }
      }),
  })

  server.registerResource(
    'assistsx-skills',
    template,
    {
      title: 'AssistsX Agent Skills',
      description:
        'Agent Skills workflow corpus (skill://{product}/{skillName}/SKILL.md). ' +
        'Build: skill://assistsx-js/probe-then-build-vue-plugin/SKILL.md ' +
        '(probe with execute_js / nodes, then scaffold). ' +
        'Troubleshoot: skill://assistsx-js/troubleshoot-plugin-issue/SKILL.md ' +
        '(logs + page nodes + execute_js). ' +
        (isLocalMode() ? 'Available offline without OAuth. ' : 'Requires MCP OAuth (e.g. in Cursor / Claude Code / Codex / OpenCode) and an active subscription. ') +
        'Do not list/read every skill file; read SKILL.md first, then 1–2 references.',
      mimeType: 'text/markdown',
    },
    async (uri, variables) =>
      runWithAuthStore(store, async () => {
        await ensureAuthAndSubscription()
        const href = uri.href
        let entry = index.byUri.get(href)
        if (!entry) {
          const product = String(variables.product ?? '').trim()
          const skillName = String(variables.skillName ?? '').trim()
          const filePath = String(variables.path ?? '').trim()
          if (product && skillName && filePath) {
            entry = index.byUri.get(
              `skill://${product}/${skillName}/${filePath}`,
            )
          }
        }
        if (!entry) {
          throw new Error(`Unknown skill resource: ${href}`)
        }
        return {
          contents: [
            {
              uri: entry.uri,
              mimeType: entry.mimeType,
              text: entry.body,
            },
          ],
        }
      }),
  )
}
