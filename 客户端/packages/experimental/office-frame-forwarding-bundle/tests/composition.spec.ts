/** The opt-in layer loads actual consumers; it never replaces the default document fallback. */
import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'

it('composes the real texture bridge, frame service, and Office consumer in one optional layer', async () => {
  const entryPath = '../src/index.ts'
  const mod = await import(entryPath).catch(() => undefined)
  expect(mod, 'the optional bundle needs a real Loader entry').toBeDefined()
  if (mod === undefined) return
  expect('default' in mod).toBe(false)
  const { loadOverlayPatches } = await import('@deepseek-ai/dsh-app-boot')
  const { fileURLToPath } = await import('node:url')
  const rows = loadOverlayPatches('office-native', fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)))
    .flatMap(patch => patch.insert ?? [])
  expect(rows.map(row => row.name)).toEqual([
    '@deepseek-ai/dsh-shared-texture', '@deepseek-ai/dsh-frame-forwarding', '@deepseek-ai/dsh-client-ui-office-frame-forwarding',
  ])
  const profile = await readFile(new URL('../../../bundle/web-app/cordis.patch.yml', import.meta.url), 'utf8')
  expect(profile).not.toContain('@deepseek-ai/dsh-office-frame-forwarding-bundle')
})
