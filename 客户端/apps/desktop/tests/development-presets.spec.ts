import { fileURLToPath } from 'node:url'
import { composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { expect, it } from 'vitest'

it.each(['standard', 'ptc', 'cordis', 'minimal'])('scopes Desktop browser and optional navigation defaults in %s', preset => {
  const source = new URL('../../../packages/bundle/web-app/presets/' + preset + '.patch.yml', import.meta.url)
  const [decl] = composeEntries([loadOverlayPatches('dsh', fileURLToPath(source))])
  const rows = decl?.config.plugins as { id: string; name: string; config?: { headed?: unknown } }[]
  expect(rows.some(row => row.name === '@deepseek-ai/dsh-tool-lsp/when-available')).toBe(preset !== 'minimal')
  const browser = rows.find(row => row.id === 'tool-browser')
  if (preset === 'minimal') expect(browser).toBeUndefined()
  else expect(browser?.config?.headed).toEqual({ __jsExpr: "process.platform === 'win32' && ctx.get('profileContext')?.name === 'desktop'" })
})
