/** Recorded native batch delivery with the shipped expert implementation and real child presets. */
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const name = 'desktop-expert-batch'
export const inject = ['agentPresets', 'llm', 'subagents', 'systemPrompt', 'tools']

async function expertTools(dst) {
  const source = new URL('../../../apps/desktop/bundled-plugins/bailan-expert-orchestrator/', import.meta.url)
  const bundle = join(dst, 'bundle')
  const modules = join(bundle, 'node_modules')
  mkdirSync(join(modules, '@deepseek-ai'), { recursive: true })
  cpSync(new URL('lib/', source), join(bundle, 'lib'), { recursive: true })
  cpSync(new URL('package.json', source), join(bundle, 'package.json'))
  const cli = createRequire(new URL('../../../apps/cli/package.json', import.meta.url))
  for (const peer of ['@deepseek-ai/dsh-tools', 'js-yaml']) {
    symlinkSync(dirname(cli.resolve(`${peer}/package.json`)), join(modules, peer), process.platform === 'win32' ? 'junction' : 'dir')
  }
  return import(pathToFileURL(join(bundle, 'lib', 'tools.js')).href)
}

/** @param {import('@deepseek-ai/cordis').Context} ctx - Isolated shipped headless Host. */
export async function apply(ctx) {
  const dst = join(process.env.DSH_HOME, 'snapshot-expert-batch')
  const { registerExpertTools } = await expertTools(dst)
  const merged = join(dst, 'expert-sources', 'merged')
  mkdirSync(merged, { recursive: true })
  writeFileSync(join(merged, 'roster.json'), JSON.stringify({ core: [], sources: [] }))
  assert.equal(registerExpertTools(ctx, { dst }), true)

  const answer = 'CARD REPORT\nThe sample card is blue.\nEvidence: the card says blue.\nEND REPORT'
  const children = new Map()
  const settlements = new Set()
  // Sibling snapshot roles follow the parent's catalog publication order.
  const firstCatalog = Promise.withResolvers()
  ctx.on('session/event', (_session, event) => {
    if (event.type === 'subagent/catalog' && event.data.label === 'expert:card-reader-a') firstCatalog.resolve()
  })
  let parentId
  let parentRequests = 0
  ctx.systemPrompt.section({ name, order: 0, complete: true, text: 'Ask both card readers and retain their complete reports.' })
  ctx.on('agent/created', async ({ agent }) => {
    if (agent.session.header.parentSession) {
      const descriptor = agent.session.snapshotEvents().find(event => event.type === 'subagent/descriptor')
      assert.ok(descriptor, 'The child was created with its expert descriptor')
      if (descriptor.data.label === 'expert:card-reader-b') await firstCatalog.promise
      children.set(agent.id, agent)
    } else {
      parentId = agent.id
      agent.ctx.tools.restrict({ allow: ['summon_experts', 'read'] })
    }
    agent.ctx.systemPrompt.context({ name: 'working-directory:current', order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
      required: true, text: 'The sample card is in an isolated workspace.' })
  })
  ctx.on('subagent/end', info => { settlements.add(info.id) })
  ctx.on('llm/stream', async function* (request, next) {
    assert.ok(request.sessionId)
    if (request.sessionId === parentId) {
      const results = request.messages.filter(message => message.role === 'tool')
      switch (++parentRequests) {
        case 1:
          assert.equal(results.length, 0)
          assert.deepEqual(request.tools.map(tool => tool.name).sort(), ['read', 'summon_experts'])
          break
        case 2: {
          assert.equal(children.size, 2)
          assert.equal(settlements.size, 2)
          assert.equal(results.length, 1)
          assert.equal(results[0].toolCallId, 'sample-card-batch')
          assert.equal(results[0].isError, false)
          const json = JSON.parse(results[0].content.map(block => block.type === 'text' ? block.text : '').join(''))
          for (const result of json.results) assert.equal(result.ok, true, JSON.stringify(result))
          assert.deepEqual(json.results.map(result => ({ expert: result.expert, ok: result.ok, answer: result.answer })), [
            { expert: 'card-reader-a', ok: true, answer }, { expert: 'card-reader-b', ok: true, answer },
          ])
          for (const result of json.results) assert.deepEqual(result.execution, {
            provider: { value: 'deepseek-official', source: 'request-header' },
            model: { value: 'deepseek-v4-flash', source: 'request-header' },
            reasoningEffort: { value: null, source: 'unknown' },
            toolMode: { value: 'native', source: 'request-header' },
          })
          assert.equal(json.delivery.truncated, false)
          assert.equal(json.delivery.maxBytes, 32768)
          assert.equal(json.delivery.bytes, Buffer.byteLength(JSON.stringify(json)))
          assert.ok(json.delivery.bytes <= json.delivery.maxBytes)
          break
        }
        default:
          assert.fail('The synchronous batch must settle in one parent turn')
      }
    } else {
      assert.ok(children.has(request.sessionId))
      assert.deepEqual(request.tools.map(tool => tool.name), ['read'])
      assert.equal(request.provider, 'deepseek-official')
      assert.equal(request.model, 'deepseek-v4-flash')
    }
    yield* next()
  })
}
