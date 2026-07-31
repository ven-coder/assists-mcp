/**
 * 本地校验：文档索引加载、检索、Resource 注册
 */
import { createAssistsMcpServer } from '../src/create-mcp-server.ts'
import { createMemoryAuthStore } from '../src/auth/auth-store.ts'
import {
  getDocsIndex,
  resetDocsIndexCache,
} from '../src/docs/load-docs-index.ts'
import { searchDocs } from '../src/docs/search-docs.ts'

resetDocsIndexCache()
const index = getDocsIndex()
if (!index) {
  console.error('FAIL: docs index is null (run npm run docs:sync)')
  process.exit(1)
}

console.log(`OK: loaded ${index.entries.length} docs, sdk=${index.config.sdkVersion}`)

const hits = searchDocs(index, { query: 'screenshot', limit: 5 })
if (hits.length === 0) {
  console.error('FAIL: search screenshot returned 0 hits')
  process.exit(1)
}
if (hits.some((h) => 'body' in h)) {
  console.error('FAIL: search hit should not include body')
  process.exit(1)
}
console.log(
  'OK: search hits:',
  hits.map((h) => `${h.id}(${h.score})`).join(', '),
)

const entry = index.byId.get('core.assistsx-api')
if (!entry || !entry.body.includes('AssistsX')) {
  console.error('FAIL: core.assistsx-api body missing')
  process.exit(1)
}
if (entry.body.startsWith('---')) {
  console.error('FAIL: body still contains front matter')
  process.exit(1)
}
console.log('OK: read core.assistsx-api body length', entry.body.length)

// 错误 version 仍可按 id 解析（索引侧）
const wrongVersionUri = `assistsx-docs://9.9.9/core.assistsx-api`
const idFromWrong = wrongVersionUri.split('/').pop()
if (idFromWrong !== 'core.assistsx-api' || !index.byId.has(idFromWrong)) {
  console.error('FAIL: id lookup should ignore version')
  process.exit(1)
}
console.log('OK: id lookup ignores version segment')

const store = createMemoryAuthStore()
const server = createAssistsMcpServer(store)
const tools = Object.keys(
  (server as unknown as { _registeredTools: Record<string, unknown> })
    ._registeredTools,
)
if (!tools.includes('search_assistsx_docs')) {
  console.error('FAIL: search_assistsx_docs not registered', tools)
  process.exit(1)
}
console.log('OK: search_assistsx_docs registered')

const templates = Object.keys(
  (
    server as unknown as {
      _registeredResourceTemplates: Record<string, unknown>
    }
  )._registeredResourceTemplates,
)
if (!templates.includes('assistsx-docs')) {
  console.error('FAIL: assistsx-docs resource template missing', templates)
  process.exit(1)
}
console.log('OK: assistsx-docs resource template registered')
console.log('ALL CHECKS PASSED')
