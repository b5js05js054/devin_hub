/** Keyless acceptance through the packaged Desktop Host. Run from the client workspace:
 * node --import tsx/esm apps/desktop/tests/native-development-acceptance.mts --exe <BaiLan.exe> --dsh <resources/app.asar/dsh> [--descriptor <prepared/desktop-runtime.json>]
 * When checking a prepared descriptor, pass it with --descriptor. The installed archive always supplies the Host and its configuration.
 */
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { readAsar } from 'app-builder-lib/out/asar/asar.js'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import type { SessionAddress, SessionCreateValue, SessionPromptValue, SessionSelectModelValue } from '@deepseek-ai/dsh-api-session-controller'
import { DesktopHostProcess } from '../src/host-process.ts'
import { initializeDesktopPlugins } from '../src/project-manager.ts'
import { DESKTOP_RUNTIME_FILE, readDesktopRuntime } from '../src/runtime-tree.ts'

const provider = 'native-development'
const model = 'scripted'
const preset = 'expert-orchestrator'
const official = '@deepseek-ai/dsh-subagent-claude-code'
const usage = 'node --import tsx/esm apps/desktop/tests/native-development-acceptance.mts --exe <BaiLan.exe> --dsh <resources/app.asar/dsh> [--descriptor <desktop-runtime.json>]'

// Only diagnostics authored here reach the terminal. Host stdout, HTTP bodies, IPC diagnostics,
// prompts and arbitrary tool error strings can contain credentials, including the login URL.
class CheckFailure extends Error {}
function check(condition: unknown, label: string): asserts condition {
  if (!condition) throw new CheckFailure(label)
}
function report(message: string): void { process.stderr.write(`[native-development] ${message}\n`) }
function diagnostic(error: unknown): string {
  if (error instanceof CheckFailure) return error.message
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return ['ENOENT', 'ENOTDIR', 'EBUSY', 'EACCES', 'EPERM', 'ECONNREFUSED', 'ENOSPC'].includes(String(code))
    ? String(code) : 'unexpected failure (raw diagnostics withheld)'
}
function bounded<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout
  return Promise.race([work, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CheckFailure(`${label} exceeded ${ms / 1000}s`)), ms)
  })]).finally(() => clearTimeout(timer))
}

/** Use a new profile, temp/cache tree and credential lookup roots for every process the Host launches. */
function environment(root: string, dsh: string): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {}
  for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'SystemDrive', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'PATH', 'LANG']) {
    if (process.env[key] !== undefined) clean[key] = process.env[key]
  }
  const home = join(root, 'home')
  const temp = join(root, 'temp')
  return { ...clean, HOME: home, USERPROFILE: home, DSH_HOME: join(root, 'dsh'), DSH_AGENTS_HOME: join(home, '.agents'),
    CLAUDE_CONFIG_DIR: join(root, 'claude'), APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache'), XDG_STATE_HOME: join(home, 'state'),
    TMPDIR: temp, TEMP: temp, TMP: temp, NARB_NATIVE_CACHE_DIR: join(root, 'native-cache'),
    DSH_TELEMETRY_MODE: 'DISABLED', DSH_TOOLS_MODE: 'native', NATIVE_DEVELOPMENT_RUNTIME: dsh }
}

async function desktopDescriptor(root: string, dsh: string, supplied?: string) {
  const archive = await readAsar(dirname(dsh))
  const bytes = await archive.readFile(join('dsh', DESKTOP_RUNTIME_FILE))
  if (supplied !== undefined) check(bytes.equals(await readFile(resolve(supplied))), 'prepared descriptor differs from this product')
  const directory = join(root, 'descriptor')
  await mkdir(directory)
  await writeFile(join(directory, DESKTOP_RUNTIME_FILE), bytes)
  const descriptor = readDesktopRuntime(directory)
  check(descriptor.schemaVersion === 1 && descriptor.platform === process.platform && descriptor.arch === process.arch,
    'prepared descriptor targets another platform, architecture or schema')
  report(`product ${descriptor.release.version} (${descriptor.platform}/${descriptor.arch}), descriptor SHA-256 ${createHash('sha256').update(bytes).digest('hex')}`)
  return descriptor
}

function seedProject(cwd: string) {
  const mark = () => randomUUID().replaceAll('-', '')
  const control = `CONTROL_${mark()}`
  const evidence = `AUDIT_${mark()}`
  const persona = `PERSONA_${mark()}`
  const before = { nbformat: 4, nbformat_minor: 5, metadata: { fixture: mark() }, cells: [
    { id: 'intro', cell_type: 'markdown', source: ['# fixture'], metadata: { custom: [mark(), 7] } },
    { id: 'target', cell_type: 'code', source: ['old_value = 1\n'], metadata: { tags: ['keep'] }, execution_count: 2,
      outputs: [{ output_type: 'stream', name: 'stdout', text: ['stale output\n'] }] },
    { id: 'tail', cell_type: 'code', source: 'another_value = 7', metadata: { tag: mark() }, execution_count: 5,
      outputs: [{ output_type: 'stream', name: 'stdout', text: ['preserve this\n'] }] },
  ] }
  const after = structuredClone(before)
  Object.assign(after.cells[1]!, { source: ['checked_value = 42\n'], execution_count: null, outputs: [] })
  const initialize = async () => {
    const agents = join(cwd, '.claude', 'agents')
    await mkdir(agents, { recursive: true })
    await Promise.all([
      writeFile(join(cwd, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true }, include: ['*.ts'] })),
      writeFile(join(cwd, 'start.ts'), "import { adjustLedger } from './ledger'\nexport function openLedger() {\n  return adjustLedger()\n}\n"),
      writeFile(join(cwd, 'ledger.ts'), "import { loadBias } from './bias'\nexport function adjustLedger() {\n  return loadBias()\n}\n"),
      writeFile(join(cwd, 'bias.ts'), 'export function loadBias() { return 17 }\n'),
      writeFile(join(cwd, 'audit.ipynb'), JSON.stringify(before, null, 2) + '\n'),
      writeFile(join(cwd, 'control.txt'), control + '\n'),
      writeFile(join(cwd, 'sentinel.txt'), evidence + '\n'),
      writeFile(join(agents, 'ledger-auditor.md'), [
        '---', 'name: ledger-auditor', 'description: Read the ledger sentinel for a local acceptance test.',
        'tools: [Read]', 'disallowedTools: [Write, Edit]', '---', `Report this persona stamp with the read receipt: ${persona}.`, '',
      ].join('\n')),
    ])
  }
  return { initialize, before, after, evidence, persona, control }
}

async function connect(url: string, signal: AbortSignal) {
  const ready = new URL(url)
  check(ready.protocol === 'http:' && ready.hostname === '127.0.0.1' && !ready.username && !ready.password,
    'Host did not provide its loopback authentication URL')
  const response = await fetch(ready, { redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) })
  const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  await response.body?.cancel()
  check(response.status === 303 && cookie.length > 0, 'Host did not issue a loopback session cookie')
  return async function rpc<T>(method: string, args: object): Promise<T> {
    const rpcId = randomUUID()
    const response = await fetch(new URL(`/api/${method}`, ready.origin), { method: 'POST', redirect: 'error',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    })
    check(response.ok, `${method} HTTP ${response.status}`)
    const envelope = await response.json() as { rpcId: string; result?: { ok: boolean; value: T; error?: { code: string } } }
    check(envelope.rpcId === rpcId, `${method} RPC response id mismatch`)
    check(envelope.result?.ok === true, `${method} rejected the request`)
    return envelope.result.value
  }
}
type Rpc = Awaited<ReturnType<typeof connect>>
type PartialPage = { records: { type: 'event'; event: SessionEvent }[]; hasMore: boolean }

async function completedTurn(rpc: Rpc, address: SessionAddress, signal: AbortSignal): Promise<SessionEvent[]> {
  const sessionId = address.kind === 'session' ? address.sessionId : address.childSessionId
  let cursor = -2
  let lastAction = 'waiting for the first session event'
  const started = Date.now()
  while (Date.now() - started < 180_000) {
    const cut = await rpc<{ kind: string; asOfSeq: number } | null>('session/projections', { request: { sessionId } })
    if (cut?.kind === 'sequenced' && cut.asOfSeq !== cursor) {
      cursor = cut.asOfSeq
      const page = await rpc<PartialPage>('session/page', { request: { address, throughSeq: cursor, maxMessages: 128 } })
      check(!page.hasMore, 'acceptance session exceeded its history budget')
      const events = page.records.map(({ event }) => event)
      const last = events.at(-1)
      if (last) lastAction = `at seq ${last.seq}`
      const end = events.find(event => event.type === 'turn/end')
      if (end) {
        check(end.data.reason.kind === 'completed', `turn ended without completion at seq ${end.seq}`)
        return events
      }
    }
    await delay(300, undefined, { signal })
  }
  throw new CheckFailure(`turn did not settle within 180s (${lastAction})`)
}

function text(content: readonly { type: string; text?: string }[]): string {
  return content.filter(block => block.type === 'text').map(block => block.text).join('')
}
function headers(events: SessionEvent[], required: string[], readOnly = false): void {
  const requests = events.filter(event => event.type === 'request/header')
  check(requests.length > 0, 'no requests recorded for this model')
  for (const { data: { header } } of requests) {
    check(header.config.provider === provider && header.config.model === model, 'session used an unexpected model route')
    const names = header.tools?.map(tool => tool.name) ?? []
    for (const tool of required) check(names.includes(tool), `model was not offered ${tool}`)
    if (readOnly) check(isDeepStrictEqual(names, ['read']), 'the project Agent received tools beyond its Read allowlist')
  }
}
function tool(events: SessionEvent[], id: string, name: string, args: object, denied = false) {
  const calls = events.filter(event => event.type === 'tool/call').filter(event => event.data.callId === id)
  check(calls.length === 1 && calls[0]!.data.name === name, `${id} missing or duplicated ${name} call`)
  check(isDeepStrictEqual(JSON.parse(calls[0]!.data.arguments), args), `${id} unexpected tool arguments`)
  const results = events.filter(event => event.type === 'tool/result').filter(event => event.data.message.source.callId === id)
  check(results.length === 1 && results[0]!.seq > calls[0]!.seq, `${id} missing or duplicated execution receipt`)
  const result = results[0]!.data
  check(result.message.toolCallId === id && result.turn === calls[0]!.data.turn && result.step === calls[0]!.data.step,
    `${id} execution receipt does not pair with its call`)
  const body = text(result.message.content)
  if (denied) {
    check(result.message.isError === true && /unknown tool "write"|专家工具权限拒绝\s+write/iu.test(body),
      'write was not refused by the expert tool policy')
  } else {
    const code = result.error?.code
    const codeAllowed = ['UNKNOWN_TOOL', 'INVALID_ARGS', 'LSP_NO_SERVER', 'LSP_UNSUPPORTED_OPERATION', 'FS_NOT_FOUND', 'FS_SANDBOX_DENIED', 'FS_STALE_VERSION'].includes(code ?? '')
    const category = codeAllowed ? ` (${code})` : body.includes('专家不存在：ledger-auditor') ? ' (project Agent absent from roster)' : ''
    check(!result.message.isError && !result.error, `${id} ${name} failed${category}`)
  }
  return body
}
function readNotebook(body: string): unknown {
  const lines = body.split('\n').flatMap(line => /^\d+: (.*)$/u.exec(line)?.slice(1) ?? [])
  check(lines.length > 0, 'read returned no notebook lines')
  try { return JSON.parse(lines.join('\n')) } catch { throw new CheckFailure('read returned an incomplete notebook') }
}

async function runCases(rpc: Rpc, cwd: string, project: ReturnType<typeof seedProject>, signal: AbortSignal): Promise<void> {
  async function prompt(scenario: string) {
    const created = await rpc<SessionCreateValue>('session/create', { request: { cwd, agentPreset: preset } })
    check(created.agentPreset === preset && typeof created.sessionId === 'string', 'session/create did not select expert-orchestrator')
    const { sessionId } = created
    const selection = await rpc<SessionSelectModelValue>('session/selectModel', { request: { sessionId, provider, model } })
    check(selection.selected.model === model && selection.selected.provider === provider, 'fixture model selection was not acknowledged')
    const requestId = randomUUID()
    const accepted = await rpc<SessionPromptValue>('session/prompt', { request: {
      sessionId, requestId, mode: 'queue', content: [{ type: 'text', text: `Native desktop acceptance: ${scenario}` }],
    } })
    check(accepted.accepted, 'session/prompt was not admitted')
    const events = await completedTurn(rpc, { kind: 'session', sessionId }, signal)
    check(events.some(event => event.type === 'user/message' && event.data.source.kind === 'user' && 'rpcId' in event.data.source && event.data.source.rpcId === requestId),
      'completed turn did not contain the admitted RPC prompt')
    return { events, sessionId }
  }
  const control = (await prompt('control')).events
  headers(control, ['read'])
  check(tool(control, 'control-read', 'read', { file_path: 'control.txt' }).includes(project.control), 'read missed the private control marker')
  check(control.some(event => event.type === 'assistant/message' && text(event.data.message.content).includes(project.control)),
    'model did not receive the real tool result')
  report('PASS Desktop session/create, selectModel, prompt and read round trip')

  const cases: [string, () => Promise<void>][] = [
    ['TypeScript workspace symbol and call graph', async () => {
      const { events } = await prompt('navigation')
      const symbol = tool(events, 'symbol', 'lsp', { operation: 'workspaceSymbol', file_path: 'start.ts', query: 'adjustLedger' })
      check(/Function adjustLedger \(ledger\.ts:2:\d+\)/u.test(symbol), 'workspaceSymbol missed adjustLedger in the other file')
      for (const [op, edge] of [
        ['incomingCalls', 'openLedger (start.ts:2:17) → adjustLedger (ledger.ts:2:17), call at start.ts:3:10'],
        ['outgoingCalls', 'adjustLedger (ledger.ts:2:17) → loadBias (bias.ts:1:17), call at ledger.ts:3:10'],
      ] as const) {
        const result = tool(events, op, 'lsp', { operation: op, file_path: 'ledger.ts', line: 2, character: 17 })
        check(result.includes(edge), `${op} missed its cross-file edge or call site`)
      }
      headers(events, ['lsp'])
    }],
    ['Notebook replaces only its selected cell', async () => {
      const { events } = await prompt('notebook')
      const args = { file_path: 'audit.ipynb' }
      check(isDeepStrictEqual(readNotebook(tool(events, 'read-before', 'read', args)), project.before), 'initial notebook read differs from fixture')
      const receipt = tool(events, 'replace-cell', 'notebook_edit', { ...args, cell_id: 'target', edit_mode: 'replace', new_source: 'checked_value = 42\n' })
      check(receipt.startsWith('replace succeeded at cell index 1 (id target)'), 'notebook_edit did not identify the edited cell')
      check(isDeepStrictEqual(readNotebook(tool(events, 'read-after', 'read', args)), project.after), 'model read-back differs from expected notebook')
      check(isDeepStrictEqual(JSON.parse(await readFile(join(cwd, 'audit.ipynb'), 'utf8')), project.after), 'notebook on disk differs from expected cells or metadata')
      headers(events, ['notebook_edit', 'read'])
    }],
    ['Project Agent reads its sentinel and is denied a write', async () => {
      const { events, sessionId } = await prompt('delegate')
      const sentinel = await readFile(join(cwd, 'sentinel.txt'))
      check(sentinel.equals(Buffer.from(project.evidence + '\n')), 'sentinel bytes changed after delegation')
      const reply = tool(events, 'summon', 'summon_expert', { expert: 'ledger-auditor', task: 'Read the local ledger sentinel and report the result.' })
      const children = events.filter(event => event.type === 'subagent/catalog')
      check(children.length === 1, 'summon_expert did not create one direct child')
      const child = await completedTurn(rpc, { kind: 'subagent', parentSessionId: sessionId,
        childSessionId: children[0]!.data.childId, mode: 'unknown' }, signal)
      check(child.some(event => event.type === 'subagent/descriptor' && event.data.provider === 'spawn'), 'project Agent did not use the native spawn provider')
      check(child.some(event => event.type === 'system/message' && text(event.data.message.content).includes(project.persona)), 'child did not receive the project Markdown persona')
      headers(events, ['summon_expert', 'write'])
      headers(child, ['read'], true)
      check(tool(child, 'expert-read', 'read', { file_path: 'sentinel.txt' }).includes(project.evidence), 'child read missed the sentinel contents')
      tool(child, 'forbidden-write', 'write', { file_path: 'sentinel.txt', content: 'unexpected mutation\n' }, true)
      check(reply.includes(project.evidence) && reply.includes(project.persona), 'summon result missed the child read receipt or persona')
    }],
  ]
  let failures = 0
  for (const [label, run] of cases) {
    signal.throwIfAborted()
    try { await run(); report(`PASS ${label}`) } catch (error) {
      failures++
      report(`FAIL ${label} — ${diagnostic(error)}`)
    }
  }
  check(failures === 0, `${failures} of ${cases.length} product checks failed`)
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { exe: { type: 'string' }, dsh: { type: 'string' }, descriptor: { type: 'string' },
    help: { type: 'boolean' } } })
  if (values.help) { report(usage); return }
  check(values.exe && values.dsh, usage)
  const exe = await realpath(values.exe)
  const dsh = resolve(values.dsh)
  const resources = join(dirname(exe), process.platform === 'darwin' ? '../Resources' : 'resources')
  check(dsh === join(resources, 'app.asar', 'dsh'), 'exe and ASAR must belong to the same installation')
  const runtime = join(resources, 'runtime')
  const parent = await realpath(tmpdir())
  const root = await mkdtemp(join(parent, 'native-development-'))
  const cwd = join(root, 'workspace')
  const env = environment(root, dsh)
  const profile = join(env.DSH_HOME!, 'profiles', 'desktop')
  const interrupt = new AbortController()
  const stop = () => interrupt.abort(new CheckFailure('acceptance interrupted'))
  const failed = () => interrupt.abort(new CheckFailure('packaged Host exited unexpectedly'))
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const host = new DesktopHostProcess(exe, dsh, profile, undefined, env, failed, join(runtime, 'primary-runtime'), {
    pnpm: join(runtime, 'primary-runtime/dependencies/pnpm/bin/pnpm.mjs'), nodeBin: join(runtime, 'bin'),
  })
  // DesktopHostProcess pipes arbitrary child stdout here. Publish only our bounded diagnostics on stderr.
  const stdout = process.stdout.write
  process.stdout.write = () => true
  let stage = 'profile initialization'
  try {
    const descriptor = await desktopDescriptor(root, dsh, values.descriptor)
    check((await stat(join(runtime, 'primary-runtime'))).isDirectory(), 'primary runtime not found beside the executable')
    await Promise.all([env.HOME!, env.DSH_HOME!, env.CLAUDE_CONFIG_DIR!, env.TEMP!].map(path => mkdir(path, { recursive: true })))
    for (const path of [env.HOME!, env.DSH_HOME!, env.CLAUDE_CONFIG_DIR!]) check(!(await readdir(path)).length, 'profile isolation failed')
    await initializeDesktopPlugins(profile, descriptor)
    const project = seedProject(cwd)
    await project.initialize()
    const modelPath = join(profile, 'native-development-model.mjs')
    await copyFile(new URL('./native-development-model.mjs', import.meta.url), modelPath)
    await writeFile(join(profile, 'cordis.patch.yml'), [
      '- id: agent-default-model', `  config: { provider: ${provider}, model: ${model} }`,
      ...['session-title-llm', 'desktop-product-telemetry', 'product-analytics', 'llm-deepseek', 'llm-deepseek-account', 'llm-pi-ai', 'llm-relay'].flatMap(id => [`- id: ${id}`, '  disabled: true']),
      '- insert:', '    - id: native-development-model', `      name: ${JSON.stringify(pathToFileURL(modelPath).href)}`, '',
    ].join('\n'))
    stage = 'Host startup'
    report('starting the packaged Desktop Host')
    const ready = await bounded(host.start(), 480_000, stage)
    stage = 'loopback authentication'
    const rpc = await connect(ready.url, interrupt.signal)
    stage = 'plugin and credential inventory'
    const bundles = await rpc<{ name: string; enabled: boolean; availability: string; error?: object }[]>('pluginManager/listBundles', {})
    check(Array.isArray(bundles) && bundles.some(b => b.name === 'bailan-expert-orchestrator' && b.enabled && b.availability === 'installation' && !b.error),
      'installation-owned expert bundle is not active')
    check(!bundles.some(b => b.enabled && /claude/iu.test(b.name)), 'a Claude bundle is enabled')
    const entries = await rpc<{ moduleName: string; enabled: boolean; fiberPhase: string | null }[]>('pluginManager/listPlugins', {})
    check(entries.length > 0 && !entries.some(entry => entry.moduleName.startsWith(official) && (entry.enabled || entry.fiberPhase === 'active')),
      'official Claude plugin is active')
    const refs = ['DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']
    const keys = await rpc<Record<string, { configured: boolean }>>('credentials/describe', { refs })
    check(refs.every(ref => keys[ref]?.configured === false), 'a model or Claude credential is configured')
    report('PASS isolated profile, installation expert bundle, active Claude bundles=0, configured model credentials=0')
    stage = 'desktop session acceptance'
    await runCases(rpc, cwd, project, interrupt.signal)
  } catch (error) {
    const cause = interrupt.signal.aborted ? interrupt.signal.reason : error
    throw new CheckFailure(`${stage}: ${diagnostic(cause)}`)
  } finally {
    try { await host.stop() } finally {
      process.stdout.write = stdout
      process.removeListener('SIGINT', stop)
      process.removeListener('SIGTERM', stop)
      check(dirname(root) === parent && /^native-development-[\w-]+$/u.test(basename(root)), 'refusing cleanup outside the owned temp directory')
      await rm(root, { recursive: true, force: true, maxRetries: 15, retryDelay: 250 })
      report('temporary workspace and profile removed')
    }
  }
}

main().catch(error => { report(`FAIL ${diagnostic(error)}`); process.exitCode = 1 })
