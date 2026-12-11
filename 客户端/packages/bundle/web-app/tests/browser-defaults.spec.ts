/** Profile defaults and explicit overrides for the shipped Browser entry. */
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import * as Browser from '@deepseek-ai/dsh-client-ui-sidebar-browser'
import { expect, it, onTestFinished } from 'vitest'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { Config as BrowserConfig } from '@deepseek-ai/dsh-tool-browser'

it.each([
  ...['standard', 'ptc', 'cordis'].map(preset => ({ preset, path: '../presets/' + preset + '.patch.yml' })),
  { preset: 'expert-orchestrator', path: '../../../../apps/desktop/bundled-plugins/bailan-expert-orchestrator/cordis.patch.yml' },
])('refuses missing same-page consumers in the Desktop $preset composition only', async ({ preset, path }) => {
  const patches = loadOverlayPatches('browser-route', fileURLToPath(new URL(path, import.meta.url)))
  const declaration = patches.flatMap(patch => patch.insert ?? []).find(row => row.id === 'preset-' + preset)
  const plugins = (declaration?.config as { plugins: EntryOptions[] }).plugins
  const browser = plugins.find(row => row.id === 'tool-browser')
  if (browser === undefined) throw new Error('Preset contains no browser row')
  for (const profile of ['desktop', 'web']) {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    ctx.provide('profileContext', { name: profile, dir: '/profile', patchPath: '/profile/cordis.patch.yml',
      installAnchor: '/profile/package.json', cwd: '/workspace', home: '/home', startedBundles: [], overlays: [], telemetryDisabledEnv: undefined })
    let unbound: string | undefined
    const probe = { Config: BrowserConfig, apply: (_ctx: Context, config: { unbound?: string }) => { unbound = config.unbound } }
    ctx.baseUrl = 'file:///'
    await ctx.plugin(Loader).await()
    ctx.loader.builtins.route = probe
    await ctx.loader.root.update([{ ...browser, name: 'cordis:route' }])
    await ctx.loader.await()
    expect(unbound).toBe(profile === 'desktop' ? 'refuse' : 'cli')
  }
})

it.each([
  { profile: 'web', override: undefined, disabled: true },
  { profile: 'custom-web', override: undefined, disabled: true },
  { profile: undefined, override: undefined, disabled: true },
  { profile: 'desktop', override: undefined, disabled: false },
  { profile: 'web', override: false, disabled: false },
  { profile: 'desktop', override: true, disabled: true },
])('applies Browser availability for $profile with override $override', async ({ profile, override, disabled }) => {
  const rows = loadOverlayPatches('browser-defaults', fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)))
    .flatMap(patch => patch.insert ?? []).filter(row => row.id === 'ui-sidebar-browser')
  expect(rows).toHaveLength(1)
  expect(rows[0]!.name).toBe('@deepseek-ai/dsh-client-ui-sidebar-browser')
  const configured = applyEntryPatches(rows, override === undefined ? [] : [{ id: 'ui-sidebar-browser', disabled: override }],
    (message) => { throw new Error(message) })
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  if (profile !== undefined) {
    ctx.provide('profileContext', {
      name: profile, dir: '/profile', patchPath: '/profile/cordis.patch.yml', installAnchor: '/profile/package.json',
      cwd: '/workspace', home: '/home', startedBundles: [], overlays: [], telemetryDisabledEnv: undefined,
    })
  }
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  // Keep the real companion in the source-plane loader without native package resolution.
  ctx.loader.builtins.browser = Browser
  await ctx.loader.root.update([{ ...configured[0]!, name: 'cordis:browser' }])
  await ctx.loader.await()
  const entry = ctx.loader.resolve('ui-sidebar-browser')
  expect(entry.disabled).toBe(disabled)
  expect(entry.fiber !== undefined).toBe(!disabled)
})
