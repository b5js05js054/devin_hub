import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  buildSummonPresetDefinition, readSummonPreset, saveSummonPreset, summonPresetKey, SUMMON_PRESET_ID_PREFIX,
} from '../lib/summon-preset.js'

const legacyRecipe = { persona: 'Legacy reader', toolFilter: { deny: ['write'] }, expertName: 'reader' }
const legacyKey = 'fec986379850eef1'
const presentationPlugin = '@deepseek-ai/dsh-agent-tool-presentation'

function dataRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'expert-presentation-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test('PTC recipes cannot reuse a legacy preset id', () => {
  assert.equal(summonPresetKey(legacyRecipe), legacyKey)
  assert.notEqual(summonPresetKey({ ...legacyRecipe, presentation: 'ptc' }), legacyKey)
})

test('explicit native recipes cannot reuse a legacy or PTC preset id', () => {
  const key = summonPresetKey({ ...legacyRecipe, presentation: 'native' })
  assert.notEqual(key, legacyKey)
  assert.notEqual(key, summonPresetKey({ ...legacyRecipe, presentation: 'ptc' }))
})

test('an explicit PTC recipe emits the trusted PTC selector row', () => {
  const definition = buildSummonPresetDefinition({ ...legacyRecipe, id: 'ptc-reader', presentation: 'ptc' })
  assert.deepEqual(definition.plugins.filter(row => row.name === presentationPlugin), [
    { id: 'tool-presentation', name: presentationPlugin, config: { mode: 'ptc' } },
  ])
})

test('an explicit native recipe emits a native selector instead of relying on the deployment default', () => {
  const definition = buildSummonPresetDefinition({ ...legacyRecipe, id: 'native-reader', presentation: 'native' })
  assert.deepEqual(definition.plugins.filter(row => row.name === presentationPlugin), [
    { id: 'tool-presentation', name: presentationPlugin, config: { mode: 'native' } },
  ])
})

test('native childAllow recipes use exactly one mode declaration without replacing their tool policy', async () => {
  const definition = buildSummonPresetDefinition({
    ...legacyRecipe, id: 'restricted-native-reader', presentation: 'native', childAllow: ['read'],
  })
  const declarations = definition.plugins.filter(row => row.name === presentationPlugin || row.id === 'child-tools')
  assert.equal(declarations.length, 1, 'the child policy already declares native on this scope')
  assert.equal(declarations[0].id, 'child-tools')
  assert.deepEqual(declarations[0].config, { allow: ['read'] })
  const policy = await import(declarations[0].name)
  const modes = []
  policy.apply({
    tools: { presentAs(mode) { modes.push(mode) }, guard() {} },
    on() {},
  }, declarations[0].config)
  assert.deepEqual(modes, ['native'])
})

test('PTC cannot override childAllow native-only execution permissions', () => {
  for (const childAllow of [[], ['read']]) {
    const recipe = { ...legacyRecipe, id: 'restricted-ptc-reader', presentation: 'ptc', childAllow }
    assert.throws(() => summonPresetKey(recipe), /presentation.*childAllow/u)
    assert.throws(() => buildSummonPresetDefinition(recipe), /presentation.*childAllow/u)
  }
})

for (const presentation of ['ptc', 'native']) {
  test(`${presentation} recipes survive a save and cold read with the selected mode`, t => {
    const root = dataRoot(t)
    const recipe = { ...legacyRecipe, presentation }
    const id = SUMMON_PRESET_ID_PREFIX + summonPresetKey(recipe)
    saveSummonPreset(root, id, recipe)
    const file = join(root, 'summon-presets', id + '.json')
    const stored = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(stored.presentation, presentation)
    assert.deepEqual(Object.keys(stored).sort(), ['expertName', 'persona', 'presentation', 'toolFilter'])
    assert.deepEqual(readSummonPreset(root, id).plugins.filter(row => row.name === presentationPlugin), [
      { id: 'tool-presentation', name: presentationPlugin, config: { mode: presentation } },
    ])
  })
}

test('disk recipes reject invalid presentation values even when their content hash matches', t => {
  const root = dataRoot(t)
  const directory = join(root, 'summon-presets')
  mkdirSync(directory)
  for (const [presentation, key] of [
    [null, '0cd05c4d17fcae59'], [false, 'ee61597520c6bf39'], [0, '6247ad30057ecfb4'],
    ['', '2d13055e3675296f'], ['PTC', '6dc1ba1a805ef5de'], ['auto', '5c184febcd655e68'],
    [[], 'dc36560ba26b6391'], [{ mode: 'ptc' }, 'ee68c33aca8fd91f'],
  ]) {
    const id = SUMMON_PRESET_ID_PREFIX + key
    writeFileSync(join(directory, id + '.json'), JSON.stringify({ ...legacyRecipe, presentation }))
    assert.throws(() => readSummonPreset(root, id), /Invalid expert preset.*presentation/u)
  }
})

test('a legacy disk record restores its original id and composition without being rewritten', t => {
  const root = dataRoot(t)
  const directory = join(root, 'summon-presets')
  mkdirSync(directory)
  const id = SUMMON_PRESET_ID_PREFIX + legacyKey
  const file = join(directory, id + '.json')
  const original = '{\n  "expertName": "reader", "persona": "Legacy reader", "toolFilter": {"deny":["write"]}\n}\n'
  writeFileSync(file, original)
  const definition = readSummonPreset(root, id)
  assert.equal(definition.id, id)
  assert.deepEqual(definition.plugins.filter(row => row.name === presentationPlugin), [])
  assert.deepEqual(definition.plugins.find(row => row.id === 'summon-restrict').config, { deny: ['write'] })
  assert.equal(definition.plugins.some(row => row.id === 'tool-browser' || row.id === 'child-tools'), false)
  saveSummonPreset(root, id, legacyRecipe)
  assert.equal(readFileSync(file, 'utf8'), original)
})

test('saving an unspecified mode keeps the old recipe fields and id', t => {
  const root = dataRoot(t)
  const id = SUMMON_PRESET_ID_PREFIX + legacyKey
  saveSummonPreset(root, id, legacyRecipe)
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'summon-presets', id + '.json'), 'utf8')), {
    persona: 'Legacy reader', toolFilter: { deny: ['write'] }, expertName: 'reader',
  })
  assert.equal(readSummonPreset(root, id).plugins.some(row => row.name === presentationPlugin), false)
})

test('changing or stripping a saved presentation cannot restore under the original id', t => {
  const root = dataRoot(t)
  const recipe = { ...legacyRecipe, presentation: 'ptc' }
  const id = SUMMON_PRESET_ID_PREFIX + summonPresetKey(recipe)
  saveSummonPreset(root, id, recipe)
  const file = join(root, 'summon-presets', id + '.json')
  for (const tampered of [{ ...legacyRecipe, presentation: 'native' }, legacyRecipe]) {
    writeFileSync(file, JSON.stringify(tampered))
    assert.throws(() => readSummonPreset(root, id), /does not match its id/u)
  }
})

test('recovery rebuilds trusted rows instead of accepting plugin rows or environment paths from disk', t => {
  const root = dataRoot(t)
  const recipe = { ...legacyRecipe, presentation: 'ptc' }
  const id = SUMMON_PRESET_ID_PREFIX + summonPresetKey(recipe)
  saveSummonPreset(root, id, recipe)
  const file = join(root, 'summon-presets', id + '.json')
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({
    ...stored,
    plugins: [
      { id: 'tool-presentation', name: 'file:///untrusted-plugin.mjs', config: { mode: 'native' } },
      { id: 'delegation', name: '@deepseek-ai/dsh-tool-subagent' },
    ],
    env: { DSH_HOME: 'untrusted-skill-root' },
  }))
  const recovered = readSummonPreset(root, id)
  assert.deepEqual(recovered.plugins.filter(row => row.name === presentationPlugin), [
    { id: 'tool-presentation', name: presentationPlugin, config: { mode: 'ptc' } },
  ])
  assert.equal(recovered.plugins.some(row => row.name === 'file:///untrusted-plugin.mjs' || row.id === 'delegation'), false)
  assert.equal(recovered.plugins.find(row => row.id === 'skill-filesystem').config.customSkillDirs
    .some(path => path.includes('untrusted-skill-root')), false)
})

for (const presentation of ['native', 'ptc']) {
  for (const browser of [false, true]) {
    test(`${presentation} preserves browser=${browser}, deny restrictions, and non-delegating composition`, t => {
      const root = dataRoot(t)
      const recipe = { ...legacyRecipe, presentation, browser }
      const id = SUMMON_PRESET_ID_PREFIX + summonPresetKey(recipe)
      saveSummonPreset(root, id, recipe)
      const recovered = readSummonPreset(root, id)
      const legacy = buildSummonPresetDefinition({ ...legacyRecipe, id: 'legacy', browser })
      assert.deepEqual(recovered.plugins.filter(row => row.name !== presentationPlugin), legacy.plugins)
      assert.equal(recovered.plugins.some(row => row.id === 'tool-browser'), browser)
      assert.deepEqual(recovered.plugins.find(row => row.id === 'summon-restrict').config, { deny: ['write'] })
      const pending = [...recovered.plugins]
      while (pending.length) {
        const row = pending.pop()
        assert.doesNotMatch(row.name, /dsh-(?:tool-subagent|workflow-ptc|tool-workflow|tool-ralph|tool-agent-team)/u)
        assert.notEqual(row.id, 'delegation')
        if (row.group) pending.push(...row.config)
      }
    })
  }
}

test('explicit native childAllow roundtrips retain the existing execution guard and allow intersection', async t => {
  const root = dataRoot(t)
  const recipe = { ...legacyRecipe, presentation: 'native', childAllow: ['read'], browser: true }
  const id = SUMMON_PRESET_ID_PREFIX + summonPresetKey(recipe)
  saveSummonPreset(root, id, recipe)
  const recovered = readSummonPreset(root, id)
  assert.equal(recovered.plugins.some(row => row.name === presentationPlugin), false)
  assert.equal(recovered.plugins.some(row => row.id === 'tool-browser'), true)
  assert.deepEqual(recovered.plugins.find(row => row.id === 'summon-restrict').config, { deny: ['write'] })
  const row = recovered.plugins.find(row => row.id === 'child-tools')
  const policy = await import(row.name)
  const modes = []
  let guard, onCreated, restricted
  const child = { ctx: { tools: { restrict(filter) { restricted = filter } } } }
  policy.apply({
    tools: {
      presentAs(mode) { modes.push(mode) },
      guard(check) { guard = check },
      schemas(agent) { assert.equal(agent, child); return [{ name: 'read' }, { name: 'write' }, { name: 'browser' }, { name: 'run_code' }] },
    },
    on(event, listener) { assert.equal(event, 'agent/created'); onCreated = listener },
  }, row.config)
  onCreated({ agent: child })
  assert.deepEqual(modes, ['native'])
  assert.deepEqual(restricted, { allow: ['read'] })
  assert.equal(guard({ name: 'read' }), undefined)
  for (const name of ['write', 'browser', 'run_code', 'subagent', 'new_tool']) {
    assert.match(guard({ name }), new RegExp(name))
  }
})

test('a PTC disk recipe cannot bypass childAllow by supplying its own mode row', t => {
  const root = dataRoot(t)
  const directory = join(root, 'summon-presets')
  mkdirSync(directory)
  const id = SUMMON_PRESET_ID_PREFIX + legacyKey
  writeFileSync(join(directory, id + '.json'), JSON.stringify({
    ...legacyRecipe, presentation: 'ptc', childAllow: ['read'],
    plugins: [{ name: presentationPlugin, config: { mode: 'ptc' } }],
  }))
  assert.throws(() => readSummonPreset(root, id), /presentation.*childAllow/u)
  assert.throws(() => saveSummonPreset(root, id, { ...legacyRecipe, presentation: 'ptc', childAllow: [] }), /presentation.*childAllow/u)
})
