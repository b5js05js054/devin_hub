/** Real YAML composition with production connector services; only the third-party CLI process is scripted. */
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PassThrough } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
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

class VendorProcess extends SubprocessRuntime {
  readonly commands: readonly string[][] = []
  resolveExecutable(command: string): Promise<string> { return Promise.resolve(command) }
  terminalEnvironment() { return Promise.resolve({ platform: 'posix' as const }) }
  spawn(spec: SubprocessSpawnSpec) {
    const stdout = new PassThrough(), stderr = new PassThrough()
    const name = basename(spec.argv[0]!)
    let response = name.startsWith('lark-cli') ? JSON.stringify({ appId: 'fixture-app', identities: { user: { status: 'missing', available: false } } })
      : name.startsWith('wecom-cli') ? 'Status: unauthorized' : name.startsWith('tmeet') ? 'Not logged in.' : JSON.stringify({ authenticated: false })
    queueMicrotask(() => { stdout.end(response); stderr.end() })
    return { stdin: undefined, stdout, stderr, control: undefined, collected: {}, done: Promise.resolve({ exitCode: 0, signal: null }), terminate() {}, waitForExit: () => Promise.resolve(true) }
  }
}

it('publishes four CLI paths, their skills and seven disconnected accounts from the Loader without vendor sign-in', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-seven-connectors-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const bin = join(root, 'bin'), skills = join(root, 'skills')
  await mkdir(bin); await mkdir(skills)
  await mkdir(join(skills, 'dingtalk-shared'))
  await writeFile(join(skills, 'dingtalk-shared', 'SKILL.md'), '---\nname: dingtalk-shared\ndescription: Fixture guide\n---\nGuide\n')
  for (const program of ['lark-cli', 'wecom-cli', 'dws', 'tmeet']) { const file = join(bin, program + (process.platform === 'win32' ? '.exe' : '')); await writeFile(file, 'fixture external boundary'); await chmod(file, 0o700) }
  ctx.provide('profileContext', { name: 'test', home: root })
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, prompt: Prompt, tools: Tools, skills: Skills, accounts: Accounts, subprocess: VendorProcess, cli: CliAccounts, upstream: UpstreamSkills, manager: Manager, mcpAccounts: McpAccounts, credentials: Credentials, feishu: Feishu, wecom: Wecom, dingtalk: Dingtalk, meeting: Meeting, notion: Notion, docs: Docs, linear: Linear })
  const rows = ['prompt','tools','skills','accounts','subprocess','cli','upstream','manager','mcpAccounts'].map(name => ({ name: 'cordis:' + name }))
  const path = join(root, 'cordis.yml')
  await writeFile(path, JSON.stringify([{ name: 'cordis:credentials', config: { dshHome: root, watch: false } }, ...rows, ...['feishu','wecom','dingtalk','meeting'].map(name => ({ name: 'cordis:' + name, config: { binDir: bin, skillsDir: skills } })), ...['notion','docs','linear'].map(name => ({ name: 'cordis:' + name, config: { url: 'https://example.invalid/mcp' } }))]))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  expect((await ctx.systemPrompt.assemble()).contexts.map(item => item.name)).toEqual(expect.arrayContaining(['feishu:cli','wecom:cli','dingtalk:cli','tencent-meeting:cli']))
  expect((await ctx.skills.list()).map(item => item.name)).toEqual(expect.arrayContaining(['feishu','wecom','dingtalk','tencent-meeting']))
  const abort = new AbortController()
  const stream = ctx.connectorAccounts.watch(abort.signal)[Symbol.asyncIterator]()
  let accounts = (await stream.next()).value!.accounts
  await expect.poll(async () => {
    const snapshot = ctx.connectorAccounts.watch(new AbortController().signal)[Symbol.asyncIterator]()
    accounts = (await snapshot.next()).value!.accounts
    await snapshot.return?.()
    return accounts.map(account => [account.key, account.display.phase])
  }).toEqual(expect.arrayContaining(['feishu','wecom','dingtalk','tencent-meeting'].map(name => ['@deepseek-ai/dsh-' + name, 'disconnected'])))
  expect(accounts).toHaveLength(7)
  abort.abort(); await stream.return?.()
  expect(ctx.tools.schemas()).toEqual([])
  const owner = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:include')
  if (owner === undefined) throw new Error('fixture include owner missing')
  await owner.fiber!.dispose()
  expect(ctx.get('mcpManager')).toBeUndefined()
})
