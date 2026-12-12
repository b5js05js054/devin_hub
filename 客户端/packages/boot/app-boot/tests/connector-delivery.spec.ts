/** Actual connector patches use only the suppliers the shipped base/Web composition carries. */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader, { type EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Skills from '@deepseek-ai/dsh-skill'
import Accounts from '@deepseek-ai/dsh-client-ui-connector-account'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import CliAccounts from '@deepseek-ai/dsh-cli-account'
import UpstreamSkills from '@deepseek-ai/dsh-upstream-skills'
import Manager from '@deepseek-ai/dsh-mcp-manager'
import McpAccounts from '@deepseek-ai/dsh-mcp-account'
import * as Feishu from '@deepseek-ai/dsh-feishu'
import * as Wecom from '@deepseek-ai/dsh-wecom'
import * as Dingtalk from '@deepseek-ai/dsh-dingtalk'
import * as Meeting from '@deepseek-ai/dsh-tencent-meeting'
import * as Notion from '@deepseek-ai/dsh-notion'
import * as Docs from '@deepseek-ai/dsh-tencent-docs'
import * as Linear from '@deepseek-ai/dsh-linear'
import { SubprocessRuntime, type SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { expect, it, onTestFinished } from 'vitest'
import { composeEntries, loadOverlayPatches } from '../src/index.ts'

const repository = resolve(import.meta.dirname, '../../../..')
const connectorIds = ['feishu', 'wecom', 'dingtalk', 'tencent-meeting', 'notion', 'tencent-docs', 'linear'] as const

/** Only the external vendor process is scripted; registries and their lifecycle are production code. */
class VendorProcess extends SubprocessRuntime {
  resolveExecutable(command: string): Promise<string> { return Promise.resolve(command) }
  terminalEnvironment() { return Promise.resolve({ platform: 'posix' as const }) }
  spawn(spec: SubprocessSpawnSpec) {
    const stdout = new PassThrough(), stderr = new PassThrough()
    const name = basename(spec.argv[0]!)
    const response = name.startsWith('lark-cli')
      ? JSON.stringify({ appId: 'fixture-app', identities: { user: { status: 'missing', available: false } } })
      : name.startsWith('wecom-cli') ? 'Status: unauthorized'
        : name.startsWith('tmeet') ? 'Not logged in.' : JSON.stringify({ authenticated: false })
    queueMicrotask(() => { stdout.end(response); stderr.end() })
    return { stdin: undefined, stdout, stderr, control: undefined, collected: {},
      done: Promise.resolve({ exitCode: 0, signal: null }), terminate() {}, waitForExit: () => Promise.resolve(true) }
  }
}

const sources = {
  '@deepseek-ai/dsh-system-prompt': Prompt, '@deepseek-ai/dsh-tools': Tools, '@deepseek-ai/dsh-skill': Skills,
  '@deepseek-ai/dsh-client-ui-connector-account': Accounts, '@deepseek-ai/dsh-credentials-local': Credentials,
  '@deepseek-ai/dsh-cli-account': CliAccounts, '@deepseek-ai/dsh-upstream-skills': UpstreamSkills,
  '@deepseek-ai/dsh-mcp-manager': Manager, '@deepseek-ai/dsh-mcp-account': McpAccounts,
  '@deepseek-ai/dsh-subprocess-local': VendorProcess,
  '@deepseek-ai/dsh-feishu': Feishu, '@deepseek-ai/dsh-wecom': Wecom, '@deepseek-ai/dsh-dingtalk': Dingtalk,
  '@deepseek-ai/dsh-tencent-meeting': Meeting, '@deepseek-ai/dsh-notion': Notion,
  '@deepseek-ai/dsh-tencent-docs': Docs, '@deepseek-ai/dsh-linear': Linear,
}

/** Source-plane imports preserve the actual package names and exact shipped patch rows. */
class SourceInclude extends Include {
  override import(name: string, stack?: () => string[]): unknown {
    return Object.hasOwn(sources, name) ? sources[name as keyof typeof sources] : super.import(name, stack)
  }
}

function rowsFrom(directory: string): EntryOptions[] {
  return composeEntries([loadOverlayPatches('delivery-test', join(repository, directory, 'cordis.patch.yml'))])
}

function supplierRows(): EntryOptions[] {
  const all = composeEntries([
    loadOverlayPatches('delivery-test', join(repository, 'packages/bundle/base/cordis.patch.yml')),
    loadOverlayPatches('delivery-test', join(repository, 'packages/bundle/web-app/cordis.patch.yml')),
  ])
  return all.filter(row => Object.hasOwn(sources, row.name))
}

it.each(connectorIds)('activates separately installed %s with real shipped suppliers and withdraws its registrations', async (id) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-connector-delivery-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) })
  const bin = join(root, 'bin'), skills = join(root, 'skills')
  mkdirSync(bin); mkdirSync(skills); mkdirSync(join(skills, 'dingtalk-shared'))
  writeFileSync(join(skills, 'dingtalk-shared/SKILL.md'), '---\nname: dingtalk-shared\ndescription: Fixture guide\n---\nGuide\n')
  for (const program of ['lark-cli', 'wecom-cli', 'dws', 'tmeet']) {
    const file = join(bin, program + (process.platform === 'win32' ? '.exe' : ''))
    writeFileSync(file, 'external vendor fixture'); chmodSync(file, 0o700)
  }
  ctx.provide('profileContext', { name: 'delivery', home: root })
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = SourceInclude
  const path = join(root, 'cordis.yml')
  const suppliers = supplierRows().map(row => row.name === '@deepseek-ai/dsh-credentials-local'
    ? { ...row, config: { dshHome: root, watch: false } } : row)
  writeFileSync(path, JSON.stringify(suppliers))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  const patch = rowsFrom(`packages/connector/${id}`).map(row => ({ ...row, config: id === 'feishu'
    || id === 'wecom' || id === 'dingtalk' || id === 'tencent-meeting'
    ? { binDir: bin, skillsDir: skills } : { url: 'https://example.invalid/mcp' } }))
  const bundlePath = join(root, 'bundle.yml')
  writeFileSync(bundlePath, JSON.stringify(patch))
  const bundle = await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(bundlePath).href } })
  await ctx.loader.await()
  const app = [...ctx.loader.entries()].find(entry => entry.options.name === `@deepseek-ai/dsh-${id}`)
  expect(app, `${id}: actual bundle row`).toBeDefined()
  expect(app?.fiber?.state, `${id}: pending is not installed/usable`).toBe(2)
  for (const row of suppliers) {
    expect([...ctx.loader.entries()].find(entry => entry.options.id === row.id)?.fiber?.state, `${row.name}: supplier must run`).toBe(2)
  }
  expect(ctx.get('connectorAccounts'), 'real account registry').toBeDefined()
  const accounts = async () => {
    const controller = new AbortController()
    const stream = ctx.connectorAccounts.watch(controller.signal)[Symbol.asyncIterator]()
    try { return (await stream.next()).value?.accounts ?? [] } finally { controller.abort(); await stream.return?.() }
  }
  await expect.poll(async () => (await accounts()).map(account => account.packageName)).toContain(`@deepseek-ai/dsh-${id}`)
  if (id === 'notion' || id === 'tencent-docs' || id === 'linear') {
    await expect.poll(() => ctx.mcpManager.list()).toMatchObject([{ name: id, status: { state: 'waiting-authorization' } }])
    expect((await ctx.systemPrompt.assemble()).sections.some(section => section.name === id)).toBe(true)
    expect(ctx.tools.schemas()).toEqual([])
  } else {
    await expect.poll(async () => (await ctx.skills.list()).map(skill => skill.name)).toContain(id)
    expect((await ctx.systemPrompt.assemble()).contexts.map(context => context.name)).toContain(`${id}:cli`)
  }
  const owner = ctx.loader.resolve(bundle)
  const fibers = [...owner.subtree?.entries() ?? []].flatMap(entry => entry.fiber === undefined ? [] : [entry.fiber])
  ctx.loader.remove(bundle)
  await owner.fiber?.await()
  await Promise.all(fibers.map(fiber => fiber.await()))
  expect(await accounts()).toEqual([])
  expect((await ctx.skills.list()).some(skill => skill.name === id)).toBe(false)
  expect((await ctx.systemPrompt.assemble()).contexts.some(context => context.name === `${id}:cli`)).toBe(false)
  expect((await ctx.systemPrompt.assemble()).sections.some(section => section.name === id)).toBe(false)
  expect(ctx.get('mcpManager')?.list() ?? []).toEqual([])
})
