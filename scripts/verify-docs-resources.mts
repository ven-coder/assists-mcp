/**
 * 本地校验：三套文档索引、检索、Resource / search 工具注册
 */
import { createAssistsMcpServer } from '../src/create-mcp-server.ts'
import { createMemoryAuthStore } from '../src/auth/auth-store.ts'
import {
  getAssistsDocsIndex,
  getDocsIndex,
  getPracticesDocsIndex,
  resetDocsIndexCache,
} from '../src/docs/load-docs-index.ts'
import { searchDocs } from '../src/docs/search-docs.ts'
import {
  buildSkillsIndexJson,
  getSkillsIndex,
  resetSkillsIndexCache,
} from '../src/skills/load-skills-index.ts'

resetDocsIndexCache()
resetSkillsIndexCache()

const jsIndex = getDocsIndex()
if (!jsIndex) {
  console.error('FAIL: assistsx-js-docs index is null (run npm run docs:sync)')
  process.exit(1)
}
if (jsIndex.config.resourceScheme !== 'assistsx-js-docs') {
  console.error(
    'FAIL: expected resourceScheme assistsx-js-docs, got',
    jsIndex.config.resourceScheme,
  )
  process.exit(1)
}
console.log(
  `OK: loaded ${jsIndex.entries.length} assistsx-js-docs, sdk=${jsIndex.config.sdkVersion}`,
)

const assistsIndex = getAssistsDocsIndex()
if (!assistsIndex) {
  console.error('FAIL: assists-docs index is null (run npm run docs:sync)')
  process.exit(1)
}
if (assistsIndex.config.resourceScheme !== 'assists-docs') {
  console.error(
    'FAIL: expected resourceScheme assists-docs, got',
    assistsIndex.config.resourceScheme,
  )
  process.exit(1)
}
console.log(
  `OK: loaded ${assistsIndex.entries.length} assists-docs, sdk=${assistsIndex.config.sdkVersion}`,
)

const practicesIndex = getPracticesDocsIndex()
if (!practicesIndex) {
  console.error(
    'FAIL: assistsx-practices-docs index is null (run npm run docs:sync)',
  )
  process.exit(1)
}
if (practicesIndex.config.resourceScheme !== 'assistsx-practices-docs') {
  console.error(
    'FAIL: expected resourceScheme assistsx-practices-docs, got',
    practicesIndex.config.resourceScheme,
  )
  process.exit(1)
}
console.log(
  `OK: loaded ${practicesIndex.entries.length} assistsx-practices-docs, sdk=${practicesIndex.config.sdkVersion}`,
)

const jsHits = searchDocs(jsIndex, { query: 'screenshot', limit: 5 })
if (jsHits.length === 0) {
  console.error('FAIL: JS search screenshot returned 0 hits')
  process.exit(1)
}
if (jsHits.some((h) => 'body' in h)) {
  console.error('FAIL: search hit should not include body')
  process.exit(1)
}
console.log(
  'OK: JS search hits:',
  jsHits.map((h) => `${h.id}(${h.score})`).join(', '),
)

const assistsHits = searchDocs(assistsIndex, { query: 'AssistsCore', limit: 5 })
if (assistsHits.length === 0) {
  console.error('FAIL: Assists search AssistsCore returned 0 hits')
  process.exit(1)
}
console.log(
  'OK: Assists search hits:',
  assistsHits.map((h) => `${h.id}(${h.score})`).join(', '),
)

const practicesHits = searchDocs(practicesIndex, {
  query: 'QueueManager',
  limit: 5,
})
if (practicesHits.length === 0) {
  console.error('FAIL: Practices search QueueManager returned 0 hits')
  process.exit(1)
}
console.log(
  'OK: Practices search hits:',
  practicesHits.map((h) => `${h.id}(${h.score})`).join(', '),
)

const jsEntry = jsIndex.byId.get('core.assistsx-api')
if (!jsEntry || !jsEntry.body.includes('AssistsX')) {
  console.error('FAIL: core.assistsx-api body missing')
  process.exit(1)
}
if (jsEntry.body.startsWith('---')) {
  console.error('FAIL: JS body still contains front matter')
  process.exit(1)
}
if (!jsEntry.uri.startsWith('assistsx-js-docs://')) {
  console.error('FAIL: JS uri scheme wrong:', jsEntry.uri)
  process.exit(1)
}
console.log('OK: read core.assistsx-api body length', jsEntry.body.length)

const assistsEntry = assistsIndex.byId.get('core.find-nodes')
if (!assistsEntry || !assistsEntry.body.includes('findById')) {
  console.error('FAIL: core.find-nodes body missing')
  process.exit(1)
}
if (!assistsEntry.uri.startsWith('assists-docs://')) {
  console.error('FAIL: Assists uri scheme wrong:', assistsEntry.uri)
  process.exit(1)
}
console.log('OK: read core.find-nodes body length', assistsEntry.body.length)

const practicesEntry = practicesIndex.byId.get('practices.vue-plugin-overview')
if (!practicesEntry || !practicesEntry.body.includes('双维度')) {
  console.error('FAIL: practices.vue-plugin-overview body missing')
  process.exit(1)
}
if (!practicesEntry.uri.startsWith('assistsx-practices-docs://')) {
  console.error('FAIL: Practices uri scheme wrong:', practicesEntry.uri)
  process.exit(1)
}
console.log(
  'OK: read practices.vue-plugin-overview body length',
  practicesEntry.body.length,
)

const wrongVersionUri = `assistsx-js-docs://9.9.9/core.assistsx-api`
const idFromWrong = wrongVersionUri.split('/').pop()
if (idFromWrong !== 'core.assistsx-api' || !jsIndex.byId.has(idFromWrong)) {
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
for (const name of [
  'search_assistsx_js_docs',
  'search_assists_docs',
  'search_assistsx_practices_docs',
] as const) {
  if (!tools.includes(name)) {
    console.error(`FAIL: ${name} not registered`, tools)
    process.exit(1)
  }
  console.log(`OK: ${name} registered`)
}
if (tools.includes('search_assistsx_docs')) {
  console.error('FAIL: old tool search_assistsx_docs should not be registered')
  process.exit(1)
}

const templates = Object.keys(
  (
    server as unknown as {
      _registeredResourceTemplates: Record<string, unknown>
    }
  )._registeredResourceTemplates,
)
for (const name of [
  'assistsx-js-docs',
  'assists-docs',
  'assistsx-practices-docs',
  'assistsx-skills',
] as const) {
  if (!templates.includes(name)) {
    console.error(`FAIL: resource template ${name} missing`, templates)
    process.exit(1)
  }
  console.log(`OK: ${name} resource template registered`)
}
if (templates.includes('assistsx-docs')) {
  console.error('FAIL: old template assistsx-docs should not be registered')
  process.exit(1)
}

const skillsIndex = getSkillsIndex()
if (!skillsIndex) {
  console.error('FAIL: assistsx-skills index is null (run npm run skills:sync)')
  process.exit(1)
}
if (skillsIndex.config.resourceScheme !== 'skill') {
  console.error(
    'FAIL: expected skills resourceScheme skill, got',
    skillsIndex.config.resourceScheme,
  )
  process.exit(1)
}
const probeUri = 'skill://assistsx-js/probe-then-build-vue-plugin/SKILL.md'
const probeEntry = skillsIndex.byUri.get(probeUri)
if (!probeEntry || !probeEntry.body.includes('Probe Then Build')) {
  console.error('FAIL: missing probe-then-build-vue-plugin SKILL body')
  process.exit(1)
}
console.log(
  `OK: loaded ${skillsIndex.skills.length} skill(s), probe SKILL length`,
  probeEntry.body.length,
)
const indexJson = buildSkillsIndexJson(skillsIndex)
if (!indexJson.includes(probeUri)) {
  console.error('FAIL: skill://index.json payload missing probe uri')
  process.exit(1)
}
console.log('OK: skill://index.json payload includes probe skill')

const resources = Object.keys(
  (server as unknown as { _registeredResources: Record<string, unknown> })
    ._registeredResources,
)
if (!resources.includes('skill://index.json')) {
  console.error('FAIL: skill://index.json resource missing', resources)
  process.exit(1)
}
console.log('OK: skill://index.json resource registered')

console.log('ALL CHECKS PASSED')
