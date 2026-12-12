/** Custom edits go through the real profile Loader and atomic configuration editor. */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, onTestFinished } from 'vitest'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import Editor from '@deepseek-ai/dsh-config-editor'
import Manager from '@deepseek-ai/dsh-mcp-manager'
import Tools from '@deepseek-ai/dsh-tools'
import Prompt from '@deepseek-ai/dsh-system-prompt'

it('saves new servers disabled, preserves sibling configuration and rejects a stale revision after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-connectors-'))
  const dir = join(root, 'profiles', 'test')
  initProfile(dir, ['fixture-bundle'])
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'fixture' }))
  const bundle = join(dir, 'node_modules', 'fixture-bundle')
  await mkdir(bundle, { recursive: true })
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name: 'fixture-bundle', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  await writeFile(join(bundle, 'cordis.patch.yml'), JSON.stringify([{ insert: [
    { id: 'editor', name: 'cordis:editor' }, { id: 'tools', name: 'cordis:tools' }, { id: 'prompt', name: 'cordis:prompt' },
    { id: 'manager', name: 'cordis:manager', config: { servers: { retained: { transport: 'stdio', command: 'retained.exe', env: { KEEP: 'unchanged' }, enabled: false } } } },
    { id: 'connectors', name: 'cordis:connectors' },
  ] }]))
  await writeFile(join(dir, 'cordis.yml'), '[]\n')
  const profile: ProfileContext = { name: 'test', dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: join(root, 'package.json'), cwd: root, home: root, startedBundles: ['fixture-bundle'], overlays: [], telemetryDisabledEnv: undefined }
  const url = new URL('../src/index.ts', import.meta.url).href
  const module = await import(/* @vite-ignore */ url).catch(() => undefined)
  expect(module?.default, 'persisted custom server service exists').toBeTypeOf('function')
  const contexts: Awaited<ReturnType<typeof boot>>[] = []
  onTestFinished(async () => { for (const ctx of contexts) await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const start = async () => {
    const ctx = await boot('dsh', join(dir, 'cordis.yml'), readProfilePatches('dsh', profile), ctx => {
      ctx.provide('profileContext', profile)
      Object.assign(ctx.loader.builtins, { editor: Editor, tools: Tools, prompt: Prompt, manager: Manager, connectors: module.default })
    })
    contexts.push(ctx)
    return ctx
  }
  const ctx = await start()
  const first = ctx.connectors.listServers()
  expect(first.available).toBe(true)
  const form = await import('../src/server-form.ts')
  await ctx.connectors.saveServer({ ...form.emptyDraft(), name: 'fresh', url: 'https://example.invalid/mcp' }, first.revision)
  const current = ctx.connectors.listServers()
  expect(current.servers.find(row => row.name === 'fresh')).toMatchObject({ state: 'off' })
  const persisted = await readFile(profile.patchPath, 'utf8')
  expect(persisted).toContain('KEEP: unchanged')
  await expect(ctx.connectors.removeServer('fresh', first.revision)).rejects.toThrow('changed')
  expect(await readFile(profile.patchPath, 'utf8')).toBe(persisted)
  await ctx.fiber.dispose()
  const restored = await start()
  expect(restored.connectors.listServers().servers.map(row => row.name)).toEqual(['retained', 'fresh'])
  expect(restored.tools.schemas()).toEqual([])
})
