/** Shipped profile wiring for backported stable capabilities and explicit opt-ins. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { expect, it } from 'vitest'

function rows(file: string) {
  return loadOverlayPatches('backport-defaults', resolve(file)).flatMap(patch => patch.insert ?? [])
}

it('mounts shared stable UI capabilities and keeps the previous settings owner disabled', () => {
  const entries = rows('packages/bundle/web-app/cordis.patch.yml')
  for (const [id, name] of Object.entries({
    'ui-responsive': '@deepseek-ai/dsh-client-ui-responsive',
    'ui-context-menu': '@deepseek-ai/dsh-client-ui-context-menu',
    'ui-file-actions': '@deepseek-ai/dsh-client-ui-file-actions',
    'ui-file-drag': '@deepseek-ai/dsh-client-ui-file-drag',
    'message-quotes': '@deepseek-ai/dsh-message-quotes',
    'ui-action-cards': '@deepseek-ai/dsh-client-ui-action-cards',
    'ui-plugin-recommendations': '@deepseek-ai/dsh-client-ui-plugin-recommendations',
    'ui-creation-recommendations': '@deepseek-ai/dsh-client-ui-creation-recommendations',
    'ui-entry-customization': '@deepseek-ai/dsh-client-ui-entry-customization',
    'ui-account-notifications': '@deepseek-ai/dsh-client-ui-account-notifications',
  })) expect(entries.find(row => row.id === id), id).toMatchObject({ name })
  expect(entries.find(row => row.id === 'ui-plugin-manager')?.config).toMatchObject({ unifiedConfiguration: true })
  expect(entries.find(row => row.id === 'ui-settings-plugins')?.disabled).toBe(true)
})

it('makes document tools available to the full profiles without enabling optional session tools', () => {
  const entries = rows('packages/bundle/base/cordis.patch.yml')
  expect(entries.find(row => row.id === 'deepseek-auth')?.name).toBe('@deepseek-ai/dsh-deepseek-auth')
  expect(entries.find(row => row.id === 'office-kit')?.name).toBe('@deepseek-ai/dsh-office-kit')
  expect(entries.find(row => row.id === 'tool-document')?.name).toBe('@deepseek-ai/dsh-tool-document')
  for (const path of ['standard', 'ptc', 'cordis']) {
    const preset = rows('packages/bundle/web-app/presets/' + path + '.patch.yml')[0]
    const plugins = (preset?.config as { plugins: { id?: string; name?: string }[] }).plugins
    expect(plugins.find(row => row.id === 'tool-document')?.name, path).toBe('@deepseek-ai/dsh-tool-document')
    expect(plugins.some(row => /tool-session-(control|list)$/.test(row.name ?? ''))).toBe(false)
  }
})

it('declares every added bare stable row in its runtime resolver manifest', () => {
  for (const directory of ['base', 'web-app']) {
    const manifest = JSON.parse(readFileSync(resolve('packages/bundle', directory, 'package.json'), 'utf8')) as { name: string; dependencies: Record<string, string> }
    for (const row of rows('packages/bundle/' + directory + '/cordis.patch.yml')) {
      if (row.name?.startsWith('@deepseek-ai/')) {
        const name = row.name.startsWith('@deepseek-ai/') ? row.name.split('/').slice(0, 2).join('/') : row.name
        if (name !== manifest.name) expect(manifest.dependencies, row.name).toHaveProperty(name)
      }
    }
  }
})
