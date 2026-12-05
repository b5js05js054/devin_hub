/** Keyless standard conversations through the prepared Windows Desktop Host and its stdio bridge. */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { composeEntries, loadProfileDirectory } from '@deepseek-ai/dsh-app-boot'
import { describe, expect, it } from 'vitest'
import { webGet, webRequest } from '../../cli/tests/profiles/web/tests/default-web-process.ts'
import { resolveDesktopTargetBuildPaths } from '../scripts/desktop-build-paths.mjs'
import { stageDesktopBrowserBundle } from '../scripts/stage-browser-bundle.ts'
import { DesktopHostProcess } from '../src/host-process.ts'
import { initializeDesktopPlugins } from '../src/project-manager.ts'
import { readDesktopRuntime } from '../src/runtime-tree.ts'

const paths = resolveDesktopTargetBuildPaths({ DSH_DESKTOP_BUILD_ROOT: process.env.DSH_DESKTOP_BUILD_ROOT }, 'win32', 'x64')
const primary = join(paths.runtime, 'primary-runtime')
const node = join(primary, 'dependencies/node/bin/node.exe')
// An absolute path to a built mcp-client opts into checking the very next model request.
const candidateBridge = process.env.DSH_WCU_TEST_MCP_CLIENT
const provider = 'dsh-computer-use-win'
const entry = 'mcp-dsh-computer-use-win'
const manage = 'mcp__wincu__windows_computer_use_tools'
const health = 'mcp__wincu__windows_computer_use_health'
const prompt = 'Check the local browser lane health. Do not open a tab or inspect any windows.'

interface Report {
  offers: string[][]
  replies: { id: string; error: boolean; text: string }[]
}

function privateEnvironment(root: string): NodeJS.ProcessEnv {
  const system = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|systemroot|windir|comspec|pathext|programfiles(?:\(x86\))?|programw6432)$/iu.test(key)))
  return { ...system, DSH_HOME: root, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
    TEMP: root, TMP: root, DSH_AGENTS_HOME: join(root, '.agents'), DSH_TELEMETRY_DISABLED: '1',
    NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1',
    NO_PROXY: '127.0.0.1,localhost,::1' }
}

async function conversation(probeDisabled: boolean, signal: AbortSignal) {
  const home = await mkdtemp(join(tmpdir(), 'desktop-wincu-agent-'))
  const profile = join(home, 'profiles/desktop')
  const workspace = join(home, 'workspace')
  const report = join(home, 'model-requests.json')
  const runtime = join(home, 'application')
  const host = new DesktopHostProcess(node, runtime, profile, undefined, privateEnvironment(home), undefined, primary)
  try {
    // Use the prepared Host and its dependencies, with the candidate provider staged by the release packager.
    const modules = join(runtime, 'node_modules')
    await mkdir(modules, { recursive: true })
    await copyFile(join(paths.dsh, 'package.json'), join(runtime, 'package.json'))
    const releaseModules = join(paths.dsh, 'node_modules')
    for (const item of await readdir(releaseModules, { withFileTypes: true })) {
      if (item.name !== provider && item.isDirectory()) {
        await symlink(join(releaseModules, item.name), join(modules, item.name), 'junction')
      }
    }
    expect(stageDesktopBrowserBundle(runtime, 'win32')).toEqual([provider])
    const providerDir = join(modules, provider)
    const bridgeName = '@deepseek-ai/dsh-mcp-client'
    const bridgeDir = candidateBridge ? join(providerDir, 'node_modules', bridgeName) : join(releaseModules, bridgeName)
    if (candidateBridge) {
      // Keep the Host's Cordis and ToolRuntime identity while loading the candidate's published entry.
      await mkdir(bridgeDir, { recursive: true })
      await copyFile(join(candidateBridge, 'package.json'), join(bridgeDir, 'package.json'))
      await cp(join(candidateBridge, 'lib'), join(bridgeDir, 'lib'), { recursive: true })
    }
    const adapterRequire = createRequire(join(providerDir, 'mcp/dsh-plugin.mjs'))
    expect(adapterRequire.resolve(bridgeName)).toBe(await realpath(join(bridgeDir, 'lib/index.js')))
    await mkdir(workspace)
    const model = join(runtime, 'health-model.mjs')
    await copyFile(new URL('./desktop-computer-use-agent-model.mjs', import.meta.url), model)
    await initializeDesktopPlugins(profile, readDesktopRuntime(paths.dsh))
    const loaded = loadProfileDirectory('dsh', profile, join(runtime, 'package.json'))
    const release = loaded.layers.find(layer => layer.packageName === provider)
    if (!release) throw new Error('Fresh Windows Desktop profile did not select the staged provider')
    expect(release.packageDir).toBe(providerDir)
    const row = composeEntries([release.patches]).find(item => item.id === entry)
    if (!row) throw new Error('Selected Windows provider did not mount its MCP adapter')
    // A profile patch replaces the entire config. Keep the release's mode and restrict observation to browser health.
    await writeFile(join(profile, 'cordis.patch.yml'), JSON.stringify([
      { id: entry, config: { ...row.config, computerUseEnabled: false, browserApp: 'edge',
        browserAttachUser: false, browserSignIn: false, browserVisible: false, updateCheck: false,
        progressOverlayEnabled: false, indicatorEnabled: false,
        ...(probeDisabled && { toolPreset: 'custom', enabledTools: ['tools'] }) } },
      ...['session-title-llm', 'llm-deepseek', 'llm-relay', 'desktop-product-telemetry', 'session-telemetry-otel'].map(id => ({ id, disabled: true })),
      { id: 'session-log-deepseek', config: { enabled: false } },
      { id: 'ui-plugin-manager', config: { registryProbeEnabled: false } },
      { id: 'agent-default-model', config: { provider: 'computer-use-test', model: 'health-check' } },
      { insert: [{ id: 'health-model', name: pathToFileURL(model).href,
        config: { report, prompt, probeDisabled } }] },
    ]))
    const { url } = await host.start()
    const login = await webGet(url, signal)
    const cookie = login.headers['set-cookie']?.[0]?.split(';')[0]
    if (!cookie) throw new Error('The local Host did not issue an authentication cookie')
    const rpc = async (method: string, request: object) => {
      const rpcId = randomUUID()
      const response = await webRequest(new URL('/api/' + method, url), signal, { method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: { request } } }) })
      expect(response.status, response.text).toBe(200)
      const envelope = JSON.parse(response.text)
      expect(envelope, response.text).toMatchObject({ rpcId, result: { ok: true } })
      return envelope.result.value
    }
    const sessionId = randomUUID()
    expect(await rpc('session/create', { sessionId, cwd: workspace })).toMatchObject({ sessionId, agentPreset: 'standard' })
    expect(await rpc('session/prompt', { sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text: prompt }] }))
      .toMatchObject({ accepted: true })
    const readEnd = async () => {
      const { asOfSeq } = await rpc('session/projections', { sessionId })
      const page = await rpc('session/page', { address: { kind: 'session', sessionId }, throughSeq: asOfSeq, maxMessages: 10 })
      const end = page.records.find(({ event }: { event: { type: string } }) => event.type === 'turn/end')
      return end?.event.data.reason
    }
    await expect.poll(readEnd, { timeout: 30_000 }).toBeDefined()
    expect(await readEnd()).toEqual({ kind: 'completed' })
    return { home, ...JSON.parse(await readFile(report, 'utf8')) as Report }
  } finally {
    try { await host.stop(true) }
    finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }) }
  }
}

describe.skipIf(process.platform !== 'win32' || !existsSync(node))('prepared Windows Desktop Host', () => {
  it('offers only management, then a standard conversation can enable and call browser health', async ({ signal }) => {
    const { home, offers, replies } = await conversation(false, signal)
    const description = replies.find(reply => reply.id === 'describe-health')
    const usedDescribe = description !== undefined
    if (candidateBridge) expect(usedDescribe, 'The candidate must publish health on the next request').toBe(false)
    expect(offers, JSON.stringify(replies)).toEqual([[manage], ...usedDescribe ? [[manage]] : [], [health, manage], [health, manage]])
    expect(replies.map(reply => reply.id)).toEqual(['enable-health', ...usedDescribe ? ['describe-health'] : [], 'read-health'])
    expect(replies.every(reply => !reply.error)).toBe(true)
    expect(JSON.parse(replies[0]!.text)).toEqual({ mode: 'lazy', enabled: ['windows_computer_use_health', 'windows_computer_use_tools'] })
    if (description) expect(JSON.parse(description.text)).toMatchObject({ name: 'windows_computer_use_health', annotations: { readOnlyHint: true } })
    const result = JSON.parse(replies.at(-1)!.text)
    expect(result).toMatchObject({ ok: true, action: 'health', computerUseEnabled: false, browserEnabled: true,
      browserLane: { enabled: true, visible: false, agentProfile: join(home, 'dsh-computer-use-win/agent-browser'),
        keepSignIns: false, endpoints: [], connected: [], agent: { state: 'notStarted' } } })
    expect(result.browserLane).not.toHaveProperty('attachUser')
  }, 90_000)

  it('refuses to enable or run health when the user selected only management', async ({ signal }) => {
    const { offers, replies } = await conversation(true, signal)
    expect(offers).toEqual([[manage], [manage], [manage]])
    expect(replies).toEqual([
      { id: 'enable-health', error: true, text: expect.stringContaining('TOOL_DISABLED_IN_SETTINGS') },
      { id: 'read-health', error: true, text: expect.stringMatching(/unknown tool|not available|not found|disabled/i) },
    ])
  }, 90_000)
})
