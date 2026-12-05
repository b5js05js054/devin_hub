/** The shipped expert entry and the desktop profile's schema-derived settings page. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { parse } from 'yaml'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import SettingsForms from '@deepseek-ai/dsh-settings'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { stageDesktopExpertBundle } from '../scripts/stage-expert-bundle.ts'
import { writePackage } from './runtime-fixture.ts'

const bundle = 'bailan-expert-orchestrator'
const ns = 'dsh-expert-orchestrator'

async function fixture(config: Record<string, unknown> = {}, schema: 'installed' | 'absent' | 'incompatible' = 'installed') {
  const home = mkdtempSync(join(tmpdir(), 'desktop-expert-settings-'))
  onTestFinished(() => { rmSync(home, { recursive: true, force: true, maxRetries: 3 }) })
  vi.stubEnv('DSH_HOME', home)
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, '.claude'))
  vi.stubEnv('DSH_EXPERT_ORCHESTRATOR_SCHEMASTERY', undefined)
  vi.stubEnv('DSH_EXPERT_AUTOCLAIM', '1')
  vi.stubEnv('DSH_EXPERT_IDLE_RECLAIM', '0')
  vi.stubEnv('DSH_EXPERT_TOOL_BUDGET', '0')
  onTestFinished(() => { vi.unstubAllEnvs() })
  const dir = join(home, 'profiles', 'test')
  initProfile(dir, [bundle])
  const modules = join(dir, 'node_modules')
  writePackage(modules, '@deepseek-ai/dsh')
  const link = process.platform === 'win32' ? 'junction' : 'dir'
  for (const [name, path] of [['schemastery', '../../../vendor/schemastery'], ['dsh-tools', '../../../packages/core/tools']] as const) {
    if (name === 'schemastery' && schema !== 'installed') continue
    symlinkSync(fileURLToPath(new URL(path, import.meta.url)), join(modules, '@deepseek-ai', name), link)
  }
  symlinkSync(dirname(createRequire(import.meta.url).resolve('js-yaml/package.json')), join(modules, 'js-yaml'), link)
  if (schema === 'incompatible') {
    const legacy = join(modules, '@deepseek-ai', 'schemastery')
    mkdirSync(legacy, { recursive: true })
    writeFileSync(join(legacy, 'package.json'), JSON.stringify({ type: 'module', exports: './index.js' }))
    writeFileSync(join(legacy, 'index.js'), [
      'const field = { default() { return this }, min() { return this }, step() { return this }, toJSON() { return {} } }',
      'export default { object: () => field, number: () => field, string: () => field, boolean: () => field }',
    ].join(';'))
  }
  stageDesktopExpertBundle(dir)
  const targetDir = join(home, 'custom-preset')
  const lesson = join(targetDir, 'expert-lessons', 'README.md')
  mkdirSync(dirname(lesson), { recursive: true })
  writeFileSync(lesson, 'User lesson')
  const patchPath = join(dir, 'cordis.patch.yml')
  writeFileSync(patchPath, JSON.stringify([
    { id: 'expert-sources-remote', disabled: true },
    { id: 'preset-expert-orchestrator', disabled: true },
    { id: ns, config: { targetDir, ...config } },
  ]))
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  const profile: ProfileContext = { name: 'test', dir, home, cwd: home, patchPath, startedBundles: [bundle],
    installAnchor: join(dir, 'package.json'), overlays: [], telemetryDisabledEnv: undefined }
  const starts: string[] = []
  const start = async () => {
    const ctx = await boot('dsh', join(dir, 'cordis.yml'), readProfilePatches('dsh', profile), async (ctx) => {
      ctx.provide('profileContext', profile)
      await ctx.plugin(ConfigEditor)
      await ctx.plugin(SettingsForms)
      await ctx.plugin(SystemPrompt)
      await ctx.plugin(ToolRuntime, { mode: 'native' })
      ctx.provide('subagents', { getProvider: () => ({ capabilities: { persona: true, toolFilter: true } }),
        start(provider: string) {
          starts.push(provider)
          return { result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: 'local reply' }] }) }
        } })
    })
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await vi.waitFor(() => { expect(ctx.tools.get('summon_expert')).toBeDefined() })
    return ctx
  }
  return { ctx: await start(), home, targetDir, lesson, patchPath, start, starts }
}

function summon(ctx: Context, cwd: string, readOnly = true) {
  const id = SessionId('settings-consumer')
  const session = Session.create(id, [], { ...Session.create(id).header, cwd })
  const agent = { id, session, ctx } as Agent
  return ctx.tools.execute({ callId: ToolCallId('local-dispatch'), name: 'summon_expert', agent,
    signal: new AbortController().signal, arguments: { expert: 'generalist', task: 'Check T1.', readOnly } })
}

it('discovers the active expert settings form through the packaged Loader entry', async () => {
  const { ctx, targetDir, home, starts } = await fixture()
  expect(existsSync(join(targetDir, '.deployed-version'))).toBe(true)
  expect(ctx.settings.describe({ redactSecrets: true }).find(form => form.ns === ns)).toMatchObject({
    autoGenerate: true, applies: 'live',
  })
  expect(ctx.settings.describe().find(form => form.ns === ns)?.value).toEqual({
    autoClaim: true, expertTools: { maxResultBytes: 32768 },
  })
  expect(await summon(ctx, home)).toMatchObject({ value: { delivery: { maxBytes: 32768 } } })
  expect(starts).toEqual(['spawn'])
})

it('saves only live fields and delivers their new values to the already registered tools', async () => {
  const expertTools = { provider: 'local-fixture', maxResultBytes: 8192, extra: 'keep nested value' }
  const other = { retained: ['preserve', 'unchanged'] }
  const f = await fixture({ autoClaim: false, expertTools, other })
  const { ctx, home, patchPath, targetDir } = f
  const tool = ctx.tools.get('summon_expert')
  const describe = () => ctx.settings.describe({ redactSecrets: true }).find(row => row.ns === ns)!
  expect(describe().value).toEqual({ autoClaim: false, expertTools: { maxResultBytes: 8192 } })
  const withoutHint = await summon(ctx, home)
  expect(withoutHint).toMatchObject({ value: { answer: 'local reply', delivery: { maxBytes: 8192 } } })
  expect(await summon(ctx, home, false)).toMatchObject({ value: { ok: false, refusal: { code: 'taskboard_unavailable' } } })
  expect(f.starts).toEqual(['local-fixture'])
  const before = readFileSync(patchPath, 'utf8')
  for (const patch of [{ expertTools: { provider: 'forbidden' } }, { targetDir: home },
    { expertTools: { maxResultBytes: 4095 } }, { expertTools: { maxResultBytes: 4096.5 } }]) {
    await expect(ctx.settings.update(ns, patch)).rejects.toThrow()
  }
  expect(readFileSync(patchPath, 'utf8')).toBe(before)
  const revision = describe().revision
  await ctx.settings.mutate(ns, [
    { op: 'set', path: ['autoClaim'], value: true },
    { op: 'set', path: ['expertTools', 'maxResultBytes'], value: 4096 },
  ], revision)
  const saved = readFileSync(patchPath, 'utf8')
  await expect(ctx.settings.update(ns, { autoClaim: false }, revision)).rejects.toThrow('changed since it was read')
  expect(readFileSync(patchPath, 'utf8')).toBe(saved)
  expect(ctx.tools.get('summon_expert')).toBe(tool)
  const claimed = await summon(ctx, home)
  expect(claimed).toHaveProperty('value.answer', expect.stringContaining('auto-claim'))
  expect(claimed).toHaveProperty('value.delivery.maxBytes', 4096)
  vi.stubEnv('DSH_EXPERT_AUTOCLAIM', '0')
  expect(await summon(ctx, home)).toMatchObject({ value: { answer: 'local reply' } })
  vi.stubEnv('DSH_EXPERT_AUTOCLAIM', '1')
  const rows: unknown = parse(readFileSync(patchPath, 'utf8'))
  expect(rows).toContainEqual(expect.objectContaining({ id: ns, config: {
    targetDir, other, autoClaim: true, expertTools: { ...expertTools, maxResultBytes: 4096 },
  } }))
  expect(rows).toContainEqual({ id: 'expert-sources-remote', disabled: true })
  expect(rows).toContainEqual({ id: 'preset-expert-orchestrator', disabled: true })
  await ctx.fiber.dispose()
  const restored = await f.start()
  const afterReload = await summon(restored, home)
  expect(afterReload).toHaveProperty('value.answer', expect.stringContaining('auto-claim'))
  expect(afterReload).toHaveProperty('value.delivery.maxBytes', 4096)
  expect(f.starts).toEqual(Array(4).fill('local-fixture'))
  await restored.settings.replace(ns, {})
  expect(restored.settings.describe().find(form => form.ns === ns)?.value).toEqual({
    autoClaim: true, expertTools: { maxResultBytes: 32768 },
  })
  expect(parse(readFileSync(patchPath, 'utf8'))).toContainEqual(expect.objectContaining({ id: ns, config: {
    targetDir, other, expertTools: { provider: expertTools.provider, extra: expertTools.extra },
  } }))
  expect(readFileSync(f.lesson, 'utf8')).toBe('User lesson')
  expect(existsSync(join(home, '.agent-presets', 'expert-orchestrator'))).toBe(false)
})

it('respects a higher-priority home override when the profile is edited', async () => {
  const { ctx, home, patchPath } = await fixture({ expertTools: { maxResultBytes: 8192 } })
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([{ id: ns, config: { autoClaim: false } }]))
  const before = readFileSync(patchPath, 'utf8')
  await expect(ctx.settings.update(ns, { autoClaim: true })).rejects.toThrow('overridden')
  expect(readFileSync(patchPath, 'utf8')).toBe(before)
  expect(ctx.settings.describe().find(form => form.ns === ns)?.value).toMatchObject({ autoClaim: false })
})

it.each(['absent', 'incompatible'] as const)('runs with explicit plain settings when schemastery is %s', async (schema) => {
  const f = await fixture({ autoClaim: false, expertTools: { provider: 'offline', maxResultBytes: 6000 } }, schema)
  expect(f.ctx.settings.describe().some(row => row.ns === ns)).toBe(false)
  expect(await summon(f.ctx, f.home)).toMatchObject({ value: { answer: 'local reply', delivery: { maxBytes: 6000 } } })
  expect(f.starts).toEqual(['offline'])
  expect(readFileSync(f.lesson, 'utf8')).toBe('User lesson')
})
