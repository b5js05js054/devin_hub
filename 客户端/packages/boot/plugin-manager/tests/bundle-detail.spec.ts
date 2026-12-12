/** Installed plugin descriptions through real cordis.yml composition; no package operation runs. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { boot, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished } from 'vitest'
import PluginManager from '../src/index.ts'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection/src/rpc-host.ts'
import type { BrowserAuth } from '@deepseek-ai/dsh-client-connection/src/browser-auth.ts'
import { Peer } from '@deepseek-ai/dsh-client-connection'

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-detail-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); await rm(home, { recursive: true, force: true }) })
  const dir = join(home, 'node_modules', 'dsh-detail-example')
  await mkdir(join(dir, 'locale'), { recursive: true })
  await mkdir(join(dir, 'docs'), { recursive: true })
  await writeFile(join(home, 'package.json'), JSON.stringify({ name: 'detail-profile', dependencies: { 'dsh-detail-example': '1.0.0' } }))
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'dsh-detail-example', version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  await writeFile(join(dir, 'cordis.patch.yml'), '[]\n')
  await writeFile(join(dir, 'locale', 'zh.json'), JSON.stringify({ meta: { detail: 'docs/intro.zh.md' } }))
  await writeFile(join(dir, 'docs', 'intro.zh.md'), '---\ntitle: hidden\n---\n# 中文说明\n![示例](example.png)\n')
  await writeFile(join(dir, 'README.md'), '# English description\n')
  const profile: ProfileContext = { name: 'detail', dir: home, home, cwd: home, patchPath: join(home, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  const ctx = await boot('detail', fileURLToPath(new URL('./fixtures/detail.cordis.yml', import.meta.url)), [], ctx => {
    owner = ctx
    ctx.provide('profileContext', profile)
    new HostConnectionService(ctx, [], {} as BrowserAuth)
    ctx.loader.builtins.detailManager = PluginManager
  })
  return { ctx, dir }
}

it('reads the active language meta.detail before README without changing the installed bundle', async () => {
  const { ctx } = await fixture()
  expect(await ctx.pluginManager.readBundleDetail('dsh-detail-example', 'zh-CN')).toEqual({
    status: 'found', origin: 'locale', path: 'docs/intro.zh.md', markdown: '# 中文说明\n![示例](example.png)\n',
  })
  expect(await ctx.pluginManager.readBundleDetail('dsh-detail-example', 'en')).toEqual({
    status: 'found', origin: 'readme', path: 'README.md', markdown: '# English description\n',
  })
  expect((await ctx.pluginManager.listBundles()).find(bundle => bundle.name === 'dsh-detail-example')).toMatchObject({ installed: true, enabled: false })
})

it('serves bounded local images only to owners and refuses traversal and non-selected documents', async () => {
  const { ctx, dir } = await fixture()
  await writeFile(join(dir, 'docs', 'example.png'), new Uint8Array([137, 80, 78, 71]))
  const routes = ctx.connection.createSharedFetchHandler('/api')
  const url = (path: string, document = 'docs/intro.zh.md') => new Request(`http://host/api/plugin-manager/detail-file?${new URLSearchParams({ bundle: 'dsh-detail-example', language: 'zh', document, path })}`)
  const image = await routes.fetch(url('example.png'), ctx.connection.browserPeer)
  expect(image.status).toBe(200)
  expect(image.headers.get('Content-Type')).toBe('image/png')
  expect(image.headers.get('Content-Security-Policy')).toContain('sandbox')
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]))
  expect((await routes.fetch(url('../../outside.png'), ctx.connection.browserPeer)).status).toBe(404)
  expect((await routes.fetch(url('example.png', 'arbitrary.md'), ctx.connection.browserPeer)).status).toBe(404)
  await writeFile(join(dir, 'docs', 'example.png'), new Uint8Array(33))
  expect((await routes.fetch(url('example.png'), ctx.connection.browserPeer)).status).toBe(413)
  const guest = new Peer(ctx, { principal: { kind: 'detail-guest' } })
  expect((await routes.fetch(url('example.png'), guest)).status).toBe(403)
})

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { 'detail-guest': { readonly kind: 'detail-guest' } }
}
