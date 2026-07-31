/**
 * 注册 assistsx-js 文档 MCP Resources
 */

import {
  McpServer,
  ResourceTemplate,
} from '@modelcontextprotocol/sdk/server/mcp.js'
import { getDocsIndex } from './load-docs-index.js'

export function registerDocsResources(server: McpServer): void {
  const index = getDocsIndex()
  if (!index) {
    return
  }

  const template = new ResourceTemplate('assistsx-docs://{version}/{id}', {
    list: async () => ({
      resources: index.entries.map((entry) => ({
        uri: entry.uri,
        name: entry.id,
        title: entry.title,
        description: entry.summary,
        mimeType: 'text/markdown',
      })),
    }),
  })

  server.registerResource(
    'assistsx-docs',
    template,
    {
      title: 'assistsx-js Documentation',
      description:
        'Embedded assistsx-js developer docs (assistsx-docs://{sdkVersion}/{id}). ' +
        'When the project uses assistsx-js, first call search_assistsx_docs, then resources/read only the needed uris. ' +
        'Do not read the entire corpus.',
      mimeType: 'text/markdown',
    },
    async (uri, variables) => {
      const id = String(variables.id ?? '').trim()
      if (!id) {
        throw new Error(`Invalid docs resource URI: ${uri.href}`)
      }
      const entry = index.byId.get(id)
      if (!entry) {
        throw new Error(`Unknown assistsx-js docs id: ${id}`)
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
    },
  )
}
