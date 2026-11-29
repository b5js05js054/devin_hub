/** Verify delivery of the native Desktop summon result at the parent's model request. */
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const name = 'desktop-expert-interruption'
export const inject = ['agentPresets', 'llm', 'subagents', 'systemPrompt', 'tools']

/** Install the shipped implementation and its peers under the isolated snapshot home. */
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

/** @param {import('@deepseek-ai/cordis').Context} ctx - Isolated headless Host with the replay model. */
export async function apply(ctx) {
  const dst = join(process.env.DSH_HOME, 'snapshot-expert')
  const { registerExpertTools } = await expertTools(dst)
  const merged = join(dst, 'expert-sources', 'merged')
  mkdirSync(merged, { recursive: true })
  writeFileSync(join(merged, 'roster.json'), JSON.stringify({ core: [], sources: [] }))
  assert.equal(registerExpertTools(ctx, { dst }), true)

  let parentId
  let childId
  let settlement
  let parentRequests = 0
  ctx.systemPrompt.section({ name, order: 0, complete: true, text: 'Check the sample card and report the result.' })
  ctx.on('agent/created', ({ agent }) => {
    if (agent.session.header.parentSession) {
      childId = agent.id
    } else {
      parentId = agent.id
      agent.ctx.tools.restrict({ allow: ['read', 'summon_expert'] })
    }
    agent.ctx.systemPrompt.context({ name: 'working-directory:current', order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
      required: true, text: 'The sample card is in an isolated workspace.' })
  })
  ctx.on('subagent/end', (info) => { settlement = info })
  ctx.on('llm/stream', async function* (request, next) {
    assert.ok(request.sessionId)
    if (request.sessionId === parentId) {
      const results = request.messages.filter(message => message.role === 'tool')
      switch (++parentRequests) {
        case 1:
          assert.equal(results.length, 0)
          break
        case 2:
          assert.ok(settlement, 'The child must have settled before the parent continues')
          assert.equal(settlement.id, childId)
          assert.equal(settlement.stopReason, 'completed')
          assert.deepEqual(settlement.lastAssistantMessage, [{ type: 'text', text: '[Automated safety check interrupted this reply — please rephrase slightly and retry.]' }])
          assert.equal(results.length, 1)
          assert.equal(results[0].toolCallId, 'sample-card-review')
          assert.equal(results[0].isError, true)
          assert.deepEqual(results[0].content, [{ type: 'text', text: 'Error: 专家回复已中断（上游安全检查），本次委派已停止。' }])
          break
        default:
          assert.fail('The direct summon must settle in the original parent turn')
      }
    } else {
      assert.equal(request.sessionId, childId)
    }
    yield* next()
  })
}
