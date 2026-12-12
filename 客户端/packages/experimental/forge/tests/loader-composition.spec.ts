/** Real Loader, subprocess ownership and temporary Git; only external code-host CLI replies are fixtures. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projection from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Llm from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import Fs from '@deepseek-ai/dsh-fs-local'
import Processes from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Directory from '@deepseek-ai/dsh-working-directory'
import { afterEach, expect, it } from 'vitest'
import Forge from '../src/index.ts'
import * as GitHub from '@deepseek-ai/dsh-experimental-forge-github'
import * as GitLab from '@deepseek-ai/dsh-experimental-forge-gitlab'

const exec = promisify(execFile)
let ctx: Context | undefined
let root: string | undefined
afterEach(async () => { await ctx?.fiber.dispose(); if (root !== undefined) await rm(root, { recursive: true, force: true }) })

it('reads GitHub PR and GitLab MR checks, diff and discussions without logging in or writing, while local Git stays real', { timeout: 60_000 }, async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-forge-'))
  await exec('git', ['init', '-b', 'main', root])
  await writeFile(join(root, 'tracked.txt'), 'before\n')
  await exec('git', ['-C', root, 'add', 'tracked.txt'])
  await exec('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '-m', 'initial'])
  await writeFile(join(root, 'tracked.txt'), 'after\n')
  const calls = join(root, 'cli-calls.jsonl')
  const cli = join(root, 'external-cli.mjs')
  await writeFile(cli, String.raw`import { appendFileSync } from 'node:fs';
const [family, ...args] = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({family,args})+'\n');
if(args.some(arg=>arg==='login'||arg==='POST'||arg==='PUT'||arg==='PATCH'||arg==='DELETE')) throw new Error('unexpected external write');
const endpoint = args.find(arg=>arg.startsWith('repos/')||arg.startsWith('projects/'))??'';
const sha='1111111111111111111111111111111111111111';
const data=family==='github' ? endpoint.endsWith('/check-runs') ? {check_runs:[{name:'unit',status:'completed',conclusion:'success',html_url:'https://github.com/o/r/actions/runs/1'}]}
  : endpoint.endsWith('/comments') ? [{id:1,body:'review discussion',user:{login:'reviewer'},html_url:'https://github.com/o/r/pull/7#discussion_r1'}]
  : args.includes('Accept: application/vnd.github.v3.diff') ? 'diff --git a/tracked.txt b/tracked.txt\n--- a/tracked.txt\n+++ b/tracked.txt\n@@ -1 +1 @@\n-before\n+after\n'
  : {number:7,title:'PR fixture',state:'open',draft:false,html_url:'https://github.com/o/r/pull/7',head:{sha,ref:'feature'},base:{sha,ref:'main'}}
  : endpoint.endsWith('/pipelines') ? [{id:10,status:'success',web_url:'https://gitlab.com/g/r/-/pipelines/10'}]
  : endpoint.endsWith('/discussions') ? [{id:'thread-1',notes:[{id:1,body:'MR discussion',author:{username:'reviewer'},resolvable:true,resolved:false}]}]
  : endpoint.endsWith('/changes') ? {diff_refs:{head_sha:sha},changes:[{old_path:'tracked.txt',new_path:'tracked.txt',diff:'@@ -1 +1 @@\n-before\n+after\n'}]}
  : {iid:8,title:'MR fixture',state:'opened',draft:false,web_url:'https://gitlab.com/g/r/-/merge_requests/8',sha,source_branch:'feature',target_branch:'main',diff_refs:{base_sha:sha,head_sha:sha}};
process.stdout.write(typeof data==='string'?data:JSON.stringify(data));
`)
  ctx = new Context()
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = { agents: Agents, loop: Loop, sessions: Sessions, projections: Projection, prompt: Prompt, llm: Llm, tools: Tools,
    fs: Fs, processes: Processes, sandbox: Sandbox, policy: Policy, directory: Directory, forge: Forge, github: GitHub, gitlab: GitLab }
  for (const [name, plugin] of Object.entries(modules)) ctx.loader.builtins[name] = plugin
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify(Object.keys(modules).map(name => ({ name: `cordis:${name}`,
    ...(name === 'loop' ? { config: { agents: [] } } : name === 'policy' ? { config: { mode: 'danger-full-access' } }
      : name === 'github' || name === 'gitlab' ? { config: { command: [process.execPath, cli, name] } } : {}) }))))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect(ctx.forge.providers().map(provider => provider.id)).toEqual(['github', 'gitlab'])
  const agent = await ctx.agentLoop.create(SessionId('forge-reader'), {}, { cwd: root })
  const stop = new AbortController().signal
  const pr = await ctx.forge.read(agent, 'https://github.com/o/r/pull/7', stop)
  expect(pr).toMatchObject({ title: 'PR fixture', checks: [{ name: 'unit', state: 'success' }] })
  expect(pr.diff).toContain('+after')
  expect(pr.discussions[0]?.body).toBe('review discussion')
  const mr = await ctx.forge.read(agent, 'https://gitlab.com/g/r/-/merge_requests/8', stop)
  expect(mr).toMatchObject({ title: 'MR fixture', checks: [{ state: 'success' }] })
  expect(mr.diff).toContain('diff --git a/tracked.txt b/tracked.txt')
  expect(mr.discussions[0]?.body).toBe('MR discussion')
  const local = await ctx.forge.local(agent, stop)
  expect(local.branch).toBe('main')
  expect(local.diff).toContain('+after')
  expect(await readFile(join(root, 'tracked.txt'), 'utf8')).toBe('after\n')
  await expect(ctx.forge.write(agent, pr.ref, { kind: 'comment', body: 'not posted', expectedHead: pr.head }, stop)).rejects.toMatchObject({ code: 'FORGE_WRITE_DISABLED' })
  const commands = (await readFile(calls, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  expect(commands.length).toBeGreaterThan(2)
  expect(commands.every(call => call.args[0] === 'api')).toBe(true)
})
