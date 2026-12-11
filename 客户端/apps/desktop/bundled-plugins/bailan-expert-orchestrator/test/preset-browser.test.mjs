import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '../../../../../vendor/cordis/src/index.ts'
import Loader from '../../../../../vendor/loader/src/index.ts'
import { Config } from '../../../../../packages/browser-use/tool-browser/src/index.ts'
import { buildSummonPresetDefinition } from '../lib/summon-preset.js'

for (const profile of ['desktop', 'web', 'headless']) {
  test(`summoned browser experts require the sidebar only in the ${profile} profile`, async t => {
    const definition = buildSummonPresetDefinition({ id: 'browser-reader', persona: 'Read the page.', browser: true })
    const browser = definition.plugins.find(row => row.id === 'tool-browser')
    assert.ok(browser)
    const ctx = new Context()
    t.after(() => ctx.fiber.dispose())
    ctx.provide('profileContext', { name: profile })
    ctx.baseUrl = 'file:///'
    await ctx.plugin(Loader).await()
    let configured
    ctx.loader.builtins.route = { Config, apply: (_ctx, config) => { configured = config } }
    await ctx.loader.root.update([{ ...browser, name: 'cordis:route' }])
    await ctx.loader.await()
    assert.equal(configured?.unbound, profile === 'desktop' ? 'refuse' : 'cli')
  })
}
