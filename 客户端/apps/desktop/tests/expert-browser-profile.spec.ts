/** Keyless desktop browser acceptance. DSH_BROWSER_E2E=1 drives Chrome/Edge. DSH_EXPERT_BROWSER_DSH_ROOT selects an extracted resources/dsh; DSH_EXPERT_BROWSER_ELECTRON selects its app executable. */
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import { execa } from 'execa'
import { expect, it, onTestFinished } from 'vitest'
import { stageDesktopExpertBundle } from '../scripts/stage-expert-bundle.ts'

async function browserTestDirectory(prefix: string) {
  const cwd = await mkdtemp(join(tmpdir(), prefix))
  onTestFinished(() => rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 800 }), 120_000)
  return cwd
}

async function launchExpert(form?: string, actor: 'orchestrator' | 'summoned expert' = 'summoned expert', windows?: { cwd: string; origin: string }) {
  const cwd = windows?.cwd ?? await browserTestDirectory('expert-browser-')
  const home = join(cwd, '.dsh')
  const profile = join(home, 'profiles', 'headless')
  const runtime = process.env.DSH_EXPERT_BROWSER_DSH_ROOT
  const electron = process.env.DSH_EXPERT_BROWSER_ELECTRON
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-headless', private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', 'bailan-expert-orchestrator'] } },
  }))
  if (runtime) {
    await symlink(join(runtime, 'node_modules'), join(profile, 'node_modules'), linkType)
  } else {
    const modules = join(profile, 'node_modules', '@deepseek-ai')
    await mkdir(modules, { recursive: true })
    await symlink(fileURLToPath(new URL('../../cli', import.meta.url)), join(modules, 'dsh'), linkType)
    await symlink(fileURLToPath(new URL('../../../packages/core/tools', import.meta.url)), join(modules, 'dsh-tools'), linkType)
    await symlink(fileURLToPath(new URL('../../../packages/llm/llm', import.meta.url)), join(modules, 'dsh-llm'), linkType)
    stageDesktopExpertBundle(profile)
  }
  await writeFile(join(home, 'expert-profiles.json'), JSON.stringify({ experts: {
    'qa-test-engineer': { tools: { deny: ['browser'] } }, 'tech-writer': { tools: { allow: ['read'] } },
  } }))
  const modelPath = join(profile, 'expert-browser-model.mjs')
  await copyFile(new URL('./expert-browser-model.mjs', import.meta.url), modelPath)
  const fixtureModel = pathToFileURL(modelPath).href
  await writeFile(join(profile, 'cordis.patch.yml'), `- id: llm-deepseek
  disabled: true
- id: session-title-llm
  disabled: true
- id: tools
  config: { mode: native }
- insert:
    - id: subagent-model-selection-settings
      name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings'
    - id: agent-preset-registry
      name: '@deepseek-ai/dsh-agent-preset-registry'
      config: { default: expert-orchestrator }
    - id: expert-model
      name: '${fixtureModel}'
`)
  const deployed = join(home, '.agent-presets', 'expert-orchestrator')
  const skill = join(deployed, 'skills', 'expert-orchestration')
  await mkdir(skill, { recursive: true })
  await writeFile(join(deployed, '.deployed-version'), '2.9.8+bailan9')
  await writeFile(join(skill, 'SKILL.md'), 'Old bundled routing instructions')
  await mkdir(join(skill, 'tools'), { recursive: true })
  await writeFile(join(skill, 'tools', 'taskboard.py'), '# Old taskboard lock implementation\n')
  await writeFile(join(deployed, 'agent.cordis.yml'), "- id: tool-browser\n  name: '@deepseek-ai/dsh-tool-browser'\n")
  await writeFile(join(skill, 'lessons.md'), 'My local lesson')
  const launch = resolveExampleLaunch({
    srcBin: fileURLToPath(new URL('../../cli/src/bin.ts', import.meta.url)), sourceImport: 'tsx/esm',
    tsconfigPath: fileURLToPath(new URL('../../../tsconfig.json', import.meta.url)),
    ...(runtime && { mode: 'lib', libBin: join(runtime, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js') }),
    configArgs: ['--profile', 'headless', actor === 'orchestrator' ? 'Run a browser check.' : 'Delegate a browser check.'],
    env: {
      DSH_HOME: home, DSH_AGENTS_HOME: join(cwd, '.agents'), DSH_TELEMETRY_DISABLED: '1', DEEPSEEK_API_KEY: '',
      EXPERT_BROWSER_FORM: form, EXPERT_BROWSER_ACTOR: actor, EXPERT_BROWSER_WINDOWS: windows?.origin,
      ...(electron && { ELECTRON_RUN_AS_NODE: '1' }),
      TEMP: cwd, TMP: cwd, TMPDIR: cwd, USERPROFILE: cwd, HOME: cwd,
    },
  })
  const result = await execa(electron ?? launch.command, launch.args, { cwd, env: launch.env, input: '', timeout: windows || form ? 360_000 : 120_000, reject: false })
  const answer = result.stdout.split('\n').filter(line => !line.startsWith('[dsh-expert-orchestrator]')).join('\n').trim()
  expect(result.timedOut, `CLI deadline expired\n${result.stderr}\n${answer}`).toBe(false)
  expect(result.exitCode, result.stderr + '\n' + answer).toBe(0)
  expect((await readFile(join(deployed, '.deployed-version'), 'utf8')).trim()).toBe('2.9.8+bailan10')
  const deployedProtocol = await readFile(join(skill, 'SKILL.md'), 'utf8')
  expect(deployedProtocol).toBe(await readFile(
    join(profile, 'node_modules', 'bailan-expert-orchestrator', 'skills', 'expert-orchestration', 'SKILL.md'), 'utf8',
  ))
  expect(deployedProtocol).toContain('expert-plan-confirmation')
  expect(await readFile(join(skill, 'tools', 'taskboard.py'), 'utf8')).toBe(await readFile(
    join(profile, 'node_modules', 'bailan-expert-orchestrator', 'skills', 'expert-orchestration', 'tools', 'taskboard.py'), 'utf8',
  ))
  expect(await readFile(join(deployed, 'agent.cordis.yml'), 'utf8')).toBe(await readFile(
    join(profile, 'node_modules', 'bailan-expert-orchestrator', 'agent.cordis.yml'), 'utf8',
  ))
  expect(await readFile(join(skill, 'lessons.md'), 'utf8')).toBe('My local lesson')
  return answer
}

it('a selected BaiLan preset enforces browser denials and refuses unsupported ordinary allow lists', async () => {
  const answer = await launchExpert()
  const { results } = JSON.parse(answer) as {
    results: { expert: string; ok: boolean; answer?: string; error?: string; refusal?: { code: string } }[]
  }
  expect(results).toHaveLength(3)
  expect(results.find(item => item.expert === 'generalist')).toMatchObject({
    expert: 'generalist', ok: true, answer: 'Browser is available to the summoned expert.',
  })
  const denied = results.find(item => item.expert === 'qa-test-engineer')
  expect(denied).toMatchObject({ expert: 'qa-test-engineer', ok: true })
  expect(denied?.answer).toContain('unknown tool "browser"')
  const refused = results.find(item => item.expert === 'tech-writer')
  expect(refused).toMatchObject({
    expert: 'tech-writer', ok: false, refusal: { code: 'expert_tool_allow_unsupported' },
  })
  expect(refused?.error).toContain('tools.allow')
}, 135_000)

it.skipIf(process.env.DSH_BROWSER_E2E !== '1').each(['orchestrator', 'summoned expert'] as const)('the %s submits a local form and returns its screenshot', async (actor) => {
  const submissions: string[] = []
  const requests: string[] = []
  const site = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`)
    const url = new URL(request.url ?? '/', 'http://localhost')
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    if (url.pathname === '/receipt') {
      const name = url.searchParams.get('name') ?? ''
      submissions.push(name)
      response.end(`<!doctype html><html lang="en"><title>Submission receipt</title><h1 id="receipt">${name === 'BaiLan' ? 'Accepted BaiLan' : 'Rejected'}</h1></html>`)
    } else if (url.pathname === '/') {
      response.end('<!doctype html><html lang="en"><title>Local form</title><h1>Local form</h1><form action="/receipt"><label for="name">Name</label><input id="name" name="name" required><button id="submit">Submit</button></form></html>')
    } else { response.writeHead(404).end() }
  })
  await new Promise<void>((resolve, reject) => { site.once('error', reject).listen(0, '127.0.0.1', resolve) })
  onTestFinished(() => new Promise<void>((resolve) => { site.closeAllConnections(); site.close(() => resolve()) }))
  const address = site.address()
  if (!address || typeof address === 'string') throw new Error('missing form server port')
  const output = await launchExpert(`http://127.0.0.1:${address.port}/`, actor)
  const answer: string = actor === 'summoned expert' ? JSON.parse(output).answer : output
  expect(typeof answer).toBe('string')
  expect(submissions, `Requests: ${requests.join(', ')}\n${answer}`).toEqual(['BaiLan'])
  expect(answer).not.toMatch(/Error:|commands? (?:were|was) not run/u)
  expect(answer).toContain(`$ get text #receipt\norigin: http://127.0.0.1:${address.port}/receipt?name=BaiLan\ntext: Accepted BaiLan`)
  const screenshot = /\$ screenshot expert-receipt\.png\r?\npath: (.+?expert-receipt\.png)/u.exec(answer)?.[1]
  if (!screenshot) throw new Error(`Missing screenshot receipt in ${answer}`)
  expect(relative(tmpdir(), screenshot).replaceAll('\\', '/')).toMatch(/^expert-browser-[a-zA-Z0-9]{6}\/dsh-browser\/session-[a-f0-9]{16}\/expert-receipt\.png$/u)
  const png = await readFile(screenshot)
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  expect(png.readUInt32BE(16)).toBeGreaterThan(0)
  expect(png.readUInt32BE(20)).toBeGreaterThan(0)
  if (actor === 'summoned expert' && process.env.DSH_EXPERT_BROWSER_RECEIPT) await copyFile(screenshot, process.env.DSH_EXPERT_BROWSER_RECEIPT)
}, 450_000)

interface DesktopWindow { hwnd: number; pid: number; title: string; left: number; top: number; right: number; bottom: number }
async function windowProbe(cwd: string) {
  const systemRoot = process.env.SystemRoot
  if (!systemRoot) throw new Error('Missing Windows system root')
  const compiler = join(systemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const source = fileURLToPath(new URL('./expert-browser-windows.cs', import.meta.url))
  const exe = join(cwd, 'window-probe.exe')
  await execa(compiler, ['/nologo', '/r:System.Management.dll', '/r:System.Web.Extensions.dll', `/out:${exe}`, source], { cwd, timeout: 60_000 })
  return async (phase: string): Promise<{ owners: number[]; headless: number[]; windows: DesktopWindow[] }> => {
    const { stdout } = await execa(exe, [cwd, phase], { cwd, timeout: 100_000 })
    return JSON.parse(stdout)
  }
}

it.skipIf(process.platform !== 'win32' || process.env.DSH_BROWSER_E2E !== '1')('the Windows parent and summoned expert open independent visible windows, and only the child switches to headless', async () => {
  const cwd = await browserTestDirectory('bailan-windows-')
  const browserWindows = await windowProbe(cwd)
  const key = randomUUID().slice(0, 8)
  const title = (actor: string) => `BaiLan ${actor} ${key}`
  let parent: DesktopWindow | undefined
  let checkedHidden = false
  const site = createServer(async (request, response) => {
    const path = request.url
    const actor = path?.slice(1) ?? ''
    if (actor === 'parent' || actor === 'child') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end(`<!doctype html><html lang="en"><title>${title(actor)}</title><h1>${title(actor)}</h1></html>`)
      return
    }
    const phase = /^\/observe\/(parent|child|hidden)$/u.exec(path ?? '')?.[1]
    if (!phase || request.method !== 'POST') { response.writeHead(404).end(); return }
    try {
      const body: Buffer[] = []
      for await (const chunk of request) body.push(chunk)
      const browserResult = Buffer.concat(body).toString('utf8')
      console.info(phase, browserResult)
      // On cold startup the Win32 socket read may expire after the browser has launched.
      if (browserResult.includes('Error:')) expect(browserResult).toContain('(os error 10060)')
      const state = await browserWindows(phase)
      console.info(path, JSON.stringify(state))
      if (phase === 'parent') {
        expect(state.owners).toHaveLength(1)
        expect(state.headless).toEqual([])
        expect(state.windows).toHaveLength(1)
        parent = state.windows[0]!
        if (browserResult.includes('url:')) expect(parent.title).toContain(title('parent'))
      } else if (phase === 'child') {
        expect(state.owners).toHaveLength(2)
        expect(state.headless).toEqual([])
        expect(state.windows).toHaveLength(2)
        expect(state.windows).toContainEqual(expect.objectContaining({ hwnd: parent?.hwnd, pid: parent?.pid }))
        const child = state.windows.find(window => window.pid !== parent?.pid)
        expect(child).toBeDefined()
        expect(child?.hwnd).not.toBe(parent?.hwnd)
        if (browserResult.includes('url:')) expect(child?.title).toContain(title('child'))
        // Give the user time to inspect both live windows before switching the child.
        await new Promise(resolve => setTimeout(resolve, 6_000))
      } else {
        expect(state.owners).toHaveLength(2)
        expect(state.headless).toHaveLength(1)
        expect(state.headless[0]).not.toBe(parent?.pid)
        expect(state.windows.map(({ hwnd, pid }) => ({ hwnd, pid }))).toEqual([{ hwnd: parent?.hwnd, pid: parent?.pid }])
        checkedHidden = true
      }
      response.writeHead(200).end(title(phase))
    } catch (error) { response.writeHead(500).end(String(error)) }
  })
  await new Promise<void>((resolve, reject) => { site.once('error', reject).listen(0, '127.0.0.1', resolve) })
  onTestFinished(() => new Promise<void>((resolve) => { site.closeAllConnections(); site.close(() => resolve()) }))
  const address = site.address()
  if (!address || typeof address === 'string') throw new Error('missing window test server port')
  const answer = await launchExpert(undefined, 'orchestrator', { cwd, origin: `http://127.0.0.1:${address.port}` })
  expect(answer).toContain(title('hidden'))
  expect(checkedHidden).toBe(true)
  expect(await browserWindows('closed')).toEqual({ owners: [], headless: [], windows: [] })
}, 450_000)
