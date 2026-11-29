import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildSummonPresetDefinition, readSummonPreset, saveSummonPreset, summonPresetKey, SUMMON_PRESET_ID_PREFIX } from '../lib/summon-preset.js'

test('saving the same Markdown persona with distinct tool permissions restores distinct definitions', t => {
  const root = mkdtempSync(join(tmpdir(), 'claude-permissions-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const base = { expertName: 'reader', persona: 'Review the project.', toolFilter: null }
  const ids = new Set()
  for (const childAllow of [undefined, ['read'], []]) {
    const recipe = { ...base, childAllow }
    const id = SUMMON_PRESET_ID_PREFIX + summonPresetKey(recipe)
    ids.add(id)
    saveSummonPreset(root, id, recipe)
    const policy = readSummonPreset(root, id).plugins.find(row => row.id === 'child-tools')
    if (childAllow === undefined) assert.equal(policy, undefined)
    else {
      assert.deepEqual(policy?.config.allow, childAllow)
      const file = join(root, 'summon-presets', id + '.json')
      const changed = { ...JSON.parse(readFileSync(file)), childAllow: ['write'] }
      writeFileSync(file, JSON.stringify(changed))
      assert.throws(() => readSummonPreset(root, id), /does not match its id/)
    }
  }
  assert.equal(ids.size, 3)
})

test('the imported child uses native tools and rejects direct run_code and later registrations', async () => {
  const row = buildSummonPresetDefinition({ id: 'test', childAllow: ['read', 'lsp'] }).plugins.find(row => row.id === 'child-tools')
  const policy = await import(row.name)
  let guard, onCreated, restricted, mode
  const child = { ctx: { tools: { restrict(filter) { restricted = filter } } } }
  policy.apply({
    tools: {
      presentAs(selected) { mode = selected },
      guard(check) { guard = check },
      schemas(agent) { assert.equal(agent, child); return [{ name: 'read' }, { name: 'write' }, { name: 'run_code' }] },
    },
    on(event, listener) { assert.equal(event, 'agent/created'); onCreated = listener },
  }, row.config)
  onCreated({ agent: child })
  assert.deepEqual(restricted, { allow: ['read'] })
  assert.equal(mode, 'native')
  assert.equal(guard({ name: 'read' }), undefined)
  for (const name of ['run_code', 'write', 'new_tool']) assert.match(guard({ name }), new RegExp(name))
})
