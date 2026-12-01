import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildPresetChannelToolFilter } from '../lib/summon-preset.js'
import { registerExpertTools } from '../lib/tools.js'

for (const allow of [[], ['read']]) {
  test('preset dispatch rejects an unsupported explicit allow list: ' + JSON.stringify(allow), () => {
    assert.throws(() => buildPresetChannelToolFilter({ toolFilter: { allow, deny: ['write'] } }, null), error => {
      assert.equal(error.refusal?.code, 'expert_tool_allow_unsupported')
      assert.match(error.message, /tools.allow/u)
      return true
    })
  })
}

test('ordinary preset dispatch keeps the configured deny restrictions', () => {
  assert.deepEqual(buildPresetChannelToolFilter({ toolFilter: { deny: ['browser'] } }, null), { deny: ['browser'] })
  assert.deepEqual(buildPresetChannelToolFilter(null, { deny: ['summon_expert'] }), { deny: ['summon_expert'] })
  assert.equal(buildPresetChannelToolFilter(null, { deny: [] }), null)
})

for (const allow of [[], ['read']]) {
  test('a constrained ordinary expert never registers a preset or spawns: ' + JSON.stringify(allow), async t => {
    const root = mkdtempSync(join(tmpdir(), 'expert-preset-policy-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    for (const [key, value] of Object.entries({ DSH_HOME: root, CLAUDE_CONFIG_DIR: join(root, '.claude'), DSH_EXPERT_PROFILES: '1' })) {
      const previous = process.env[key]
      process.env[key] = value
      t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
    }
    const merged = join(root, 'expert-sources', 'merged')
    mkdirSync(merged, { recursive: true })
    writeFileSync(join(merged, 'roster.json'), JSON.stringify({ core: [{ name: 'policy-reader', file: 'policy-reader.md' }] }))
    const profile = join(root, 'expert-profiles.json')
    writeFileSync(profile, JSON.stringify({ experts: { 'policy-reader': { tools: { allow } } } }))
    const tools = new Map()
    let starts = 0
    let presets = 0
    registerExpertTools({
      tools: { register: tool => tools.set(tool.name, tool), get: name => ({ name }), schemas: () => [{ name: 'read' }, { name: 'write' }] },
      subagents: { getProvider: () => ({ capabilities: { agentPreset: true } }), start: () => { starts++; throw new Error('Unexpected dispatch') } },
      get: name => name === 'agentPresets' ? { register: () => { presets++; throw new Error('Unexpected preset registration') } } : undefined,
    }, { dst: root, profilesPaths: { homePath: profile, projectPath: join(root, '.dsh', 'expert-profiles.json') }, getExpertContentImpl: () => ({ content: 'Read the sample.' }) })
    const exec = { agent: { id: 'parent', session: { header: { cwd: root } } }, signal: new AbortController().signal }
    const args = { expert: 'policy-reader', task: 'Read the sample.', readOnly: true }
    const result = await tools.get('summon_expert').execute(args, exec)
    assert.equal(result.ok, false)
    assert.equal(result.refusal?.code, 'expert_tool_allow_unsupported')
    const batch = await tools.get('summon_experts').execute({ experts: [args] }, exec)
    assert.equal(batch.results[0].ok, false)
    assert.equal(batch.results[0].refusal?.code, 'expert_tool_allow_unsupported')
    assert.equal(starts, 0)
    assert.equal(presets, 0)
  })
}
