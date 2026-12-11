import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { registerExpertTools } from '../lib/tools.js'
import { EventEmitter } from 'node:events'
import Agents from '../../../../../packages/core/agent/src/index.ts'
import Jobs from '../../../../../packages/jobs/jobs-local/src/index.ts'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '../../../../../vendor/cordis/src/index.ts'
import Loader from '../../../../../vendor/loader/src/index.ts'
import Include, { entryListSchema } from '../../../../../vendor/include/src/index.ts'
import { load } from 'js-yaml'
import Storage from '../../../../../packages/storage/storage/src/index.ts'
import * as StorageJson from '../../../../../packages/storage/storage-json/src/index.ts'
import * as StorageDomain from '../../../../../packages/storage/storage-domain/src/index.ts'
import Sessions from '../../../../../packages/core/session/src/index.ts'
import Typert from '../../../../../packages/typert/registry/src/index.ts'
import RemoteAccess from '../../../../../packages/api/remote-access/src/index.ts'
import Gateway from '../../../../../packages/api/gateway/src/index.ts'
import { Peer } from '../../../../../packages/client/connection/src/peer.ts'
import Llm from '../../../../../packages/llm/llm/src/index.ts'
import Projections from '../../../../../packages/session/session-projection/src/index.ts'
import Prompt from '../../../../../packages/core/system-prompt/src/index.ts'
import Tools from '../../../../../packages/core/tools/src/index.ts'
import Fs from '../../../../../packages/fs/fs-local/src/index.ts'
import Directory from '../../../../../packages/session/working-directory/src/index.ts'
import Loop from '../../../../../packages/core/agent-loop/src/index.ts'
import Subagents from '../../../../../packages/subagent/subagent/src/index.ts'
import * as Spawn from '../../../../../packages/subagent/subagent-spawn-in-process/src/index.ts'
import * as Persistence from '../../../../../packages/session/session-persistence-jsonl/src/index.ts'
import { MockAdapter, textResponse } from '../../../../../packages/core/agent-loop/tests/mock-adapter.ts'

const identityUrl = new URL('../lib/agent-identity.js', import.meta.url)
const signal = () => new AbortController().signal
const entry = { parentId: 'parent-a', childId: 'child-a', source: 'bundled-core', file: 'actual-reader.md', name: 'reader', title: null, callId: 'call-a', rootCallId: 'call-root' }

async function fixture(t, root, realSpawn = false) {
  assert.ok(existsSync(identityUrl), 'expert identity service must exist')
  const { default: Identity } = await import(identityUrl.href)
  const patch = load(await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8'), { schema: entryListSchema })
  const row = patch.flatMap(item => item.insert ?? []).find(item => item.id === 'expert-identity')
  assert.ok(row, 'the shipped patch must install one expert-identity root row')
  const ownsRoot = !root
  root ??= await mkdtemp(join(tmpdir(), 'agent-identity-'))
  const ctx = new Context()
  t.after(async () => {
    await ctx.fiber.dispose()
    if (ownsRoot) await rm(root, { recursive: true, force: true, maxRetries: 5 })
  })
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify([
    { name: 'cordis:storage' }, { name: 'cordis:json', config: { root } },
    { name: 'cordis:domain', config: { backend: 'json' } }, { name: 'cordis:sessions' },
    { name: 'cordis:typert' }, { name: 'cordis:access' }, { name: 'cordis:gateway' },
    { ...row, id: 'identity', name: new URL(row.name, new URL('../cordis.patch.yml', import.meta.url)).href },
    ...(realSpawn ? [
      { name: 'cordis:llm' }, { name: 'cordis:projections' }, { name: 'cordis:prompt' }, { name: 'cordis:tools' },
      { name: 'cordis:fs' }, { name: 'cordis:directory', config: { defaultDirectory: root } },
      { name: 'cordis:agents' }, { name: 'cordis:persistence', config: { root: join(root, 'sessions'), compression: 'none' } },
      { name: 'cordis:loop', config: { agents: [] } }, { name: 'cordis:subagents' }, { name: 'cordis:spawn' },
    ] : []),
  ]))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, storage: Storage, json: StorageJson, domain: StorageDomain,
    sessions: Sessions, typert: Typert, access: RemoteAccess, gateway: Gateway, identity: Identity,
    llm: Llm, projections: Projections, prompt: Prompt, tools: Tools, fs: Fs, directory: Directory, agents: Agents, loop: Loop, subagents: Subagents, spawn: Spawn, persistence: Persistence })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const service = ctx.get('expertIdentity')
  assert.ok(service, 'Loader must publish expertIdentity')
  ctx.sessions.create('parent-a', { meta: { cwd: root, createdAt: 100 } })
  ctx.sessions.create('child-a', { meta: { cwd: root, createdAt: 200, parentSession: 'parent-a', origin: 'subagent' } })
  const peer = new Peer(ctx, { principal: { kind: 'owner' } })
  const read = id => ctx.typertGateway.invoke({ peer, namespace: 'expertIdentity', method: 'read', args: { childSessionId: id } })
  return { ctx, root, service, read, peer }
}

// Missing durability would make the second Loader generation lose an admitted expert.
test('bind commits the exact identity and a fresh Loader reads it without resolving experts', async t => {
  const first = await fixture(t)
  assert.equal(await first.read('child-a'), null)
  await first.service.bind(entry)
  assert.deepEqual(await first.read('child-a'), entry)
  const persisted = JSON.parse(await readFile(join(first.root, 'bailan_expert_identity.json'), 'utf8'))
  assert.deepEqual(persisted.tables.entries['child-a'].entry, entry)
  await first.ctx.fiber.dispose()
  const second = await fixture(t, first.root)
  assert.deepEqual(await second.read('child-a'), entry)
})

// A missing stream marker or early notification would lose the first complete commit.
test('watch returns a complete baseline and committed snapshots, then settles on unload', { timeout: 5000 }, async t => {
  const { ctx, service, peer } = await fixture(t)
  const stream = await ctx.typertGateway.stream({ peer, namespace: 'expertIdentity', method: 'watch', args: { parentSessionId: 'parent-a' } })
  const iterator = stream[Symbol.asyncIterator]()
  assert.deepEqual(await iterator.next(), { done: false, value: { entries: [] } })
  const update = iterator.next()
  await service.bind(entry)
  assert.deepEqual(await update, { done: false, value: { entries: [entry] } })
  await service.bind({ ...entry })
  const next = iterator.next()
  const identity = [...ctx.loader.entries()].find(item => item.options.id === 'identity')
  await identity.fiber.dispose()
  assert.deepEqual(await next, { done: true, value: undefined })
  assert.equal(ctx.get('expertIdentity'), undefined)
})

// A grant revoked during a durable header lookup must not release a previously authorized payload.
test('read rechecks current parent and child grants immediately before releasing metadata', async t => {
  const { ctx, service } = await fixture(t)
  await service.bind(entry)
  const held = new Set(['parent-a', 'child-a'])
  ctx.remoteAccess.registerPolicy('identity-reader', { bindings: () => [...held].map(id => ({
    role: { name: 'reader', resource: 'session', actions: ['expertIdentity/read', 'expertIdentity/watch'] }, resource: { kind: 'session', id },
  })) })
  const peer = new Peer(ctx, { principal: { kind: 'identity-reader' } })
  const read = () => ctx.typertGateway.invoke({ peer, namespace: 'expertIdentity', method: 'read', args: { childSessionId: 'child-a' } })
  held.delete('parent-a')
  await assert.rejects(read(), { code: 'expert-identity/access-denied' })
  held.add('parent-a')
  let release
  const blocked = new Promise(resolve => { release = resolve })
  const header = service.header.bind(service)
  t.mock.method(service, 'header', async (...args) => {
    const value = await header(...args)
    if (args[0] === 'child-a') { held.delete('child-a'); await blocked }
    return value
  })
  const reading = read()
  release()
  await assert.rejects(reading, { code: 'expert-identity/access-denied' })
})

async function summonFixture(t) {
  const view = await fixture(t)
  const merged = join(view.root, 'expert-sources', 'merged')
  await mkdir(merged, { recursive: true })
  await writeFile(join(merged, 'roster.json'), JSON.stringify({ core: [{ name: 'reader', file: 'actual-reader.md' }] }))
  await writeFile(join(view.root, 'roster-aliases.json'), JSON.stringify({ alias: 'reader' }))
  const tools = new Map()
  const parent = { id: 'parent-a', session: view.ctx.sessions.get('parent-a'), ctx: view.ctx, status: 'idle' }
  let disposed = false
  const host = {
    get: name => view.ctx.get(name),
    on: view.ctx.on.bind(view.ctx), effect: view.ctx.effect.bind(view.ctx),
    tools: { register: value => tools.set(value.name, value) },
    subagents: {
      getProvider: () => ({ capabilities: { persona: true, toolFilter: true } }),
      startActivation: async () => ({ childId: 'child-a', result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: 'Read complete.' }] }), dispose: async () => { disposed = true } }),
    },
  }
  registerExpertTools(host, { dst: view.root, autoClaim: false, autoClaimCwd: view.root, getExpertContentImpl: () => ({ content: 'Read the sample.' }), profilesPaths: { homePath: join(view.root, 'missing-profile.json'), projectPath: join(view.root, 'missing-project.json') } })
  const exec = { agent: parent, signal: signal(), callId: 'call-a', rootCallId: 'call-root' }
  return { ...view, host, tools, exec, disposed: () => disposed }
}

// Starting the child without binding its resolved source must leave a visible test failure.
test('one-shot summon awaits binding of the resolved definition and exact receipt', async t => {
  const view = await summonFixture(t)
  const result = await view.tools.get('summon_expert').execute({ expert: 'reader', task: 'Read this sample.', readOnly: true, background: false }, view.exec)
  assert.equal(result.answer, 'Read complete.')
  assert.deepEqual(await view.read('child-a'), entry)
  assert.equal(view.disposed(), true)
})

// Resuming must keep the creation binding even when files are renamed between turns.
test('continuable summon binds once before a resumed turn and preserves the first resolved identity', async t => {
  const view = await summonFixture(t)
  const events = new EventEmitter()
  view.host.on = (name, fn) => { events.on(name, fn); return () => events.off(name, fn) }
  view.host.subagents.getProvider = () => ({ capabilities: { persona: true, toolFilter: true }, prepareContinuable() {} })
  let started = 0
  let followed = 0
  view.host.subagents.startActivation = async () => {
    started++
    events.emit('subagent/end', { id: 'child-a', stopReason: 'max-tokens', lastAssistantMessage: [{ type: 'text', text: 'Partial read.' }] })
    return { childId: 'child-a', dispose: async () => {} }
  }
  view.host.subagents.sendMessage = async () => {
    followed++
    assert.deepEqual(await view.read('child-a'), entry)
    await writeFile(join(view.root, 'expert-sources', 'merged', 'roster.json'), JSON.stringify({ core: [{ name: 'reader', file: 'renamed.md' }] }))
    events.emit('subagent/end', { id: 'child-a', stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'Finished read.' }] })
  }
  const result = await view.tools.get('summon_expert').execute({ expert: 'reader', task: 'Read this sample.', readOnly: true, background: false }, view.exec)
  assert.match(result.answer, /Finished read[.]/u)
  assert.equal(started, 1)
  assert.equal(followed, 1)
  assert.deepEqual(await view.read('child-a'), entry)
})

// A failed durable write must not leave a continuable child available for a later turn.
test('binding failure interrupts and releases an admitted continuable child without resuming it', async t => {
  const view = await summonFixture(t)
  let interrupted = false
  let disposed = false
  let resumed = false
  view.host.subagents.getProvider = () => ({ capabilities: { persona: true, toolFilter: true }, prepareContinuable() {} })
  view.host.subagents.startActivation = async () => ({ childId: 'child-a', dispose: async () => { disposed = true } })
  view.host.subagents.sendMessage = async () => { resumed = true }
  view.host.subagents.interrupt = () => { interrupted = true }
  t.mock.method(view.service, 'bind', async () => { throw new Error('disk unavailable') })
  await assert.rejects(view.tools.get('summon_expert').execute({ expert: 'reader', task: 'Read.', readOnly: true, background: false }, view.exec), /binding failed.*child-a.*disk unavailable/u)
  assert.equal(interrupted, true)
  assert.equal(disposed, true)
  assert.equal(resumed, false)
  assert.equal(await view.read('child-a'), null)
})

// Real registry-issued JobHandle IDs must connect a single batch job to every child.
test('background batch binds every concrete child to the same real job before returning its receipt', async t => {
  const view = await summonFixture(t)
  await view.ctx.plugin(Agents)
  await view.ctx.agents.register(view.exec.agent)
  await view.ctx.plugin(Jobs)
  view.ctx.jobs.attachController()
  await writeFile(join(view.root, 'expert-sources', 'merged', 'roster.json'), JSON.stringify({ core: [
    { name: 'reader', file: 'actual-reader.md' }, { name: 'peer', file: 'actual-peer.md' },
  ] }))
  view.ctx.sessions.create('child-b', { meta: { cwd: view.root, createdAt: 300, parentSession: 'parent-a', origin: 'subagent' } })
  let next = 0
  const children = ['child-a', 'child-b']
  view.host.subagents.startActivation = async () => ({ childId: children[next++], result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: 'Read complete.' }] }), dispose: async () => {} })
  const receipt = await view.tools.get('summon_experts').execute({ background: true, experts: [
    { expert: 'reader', task: 'Read first.', readOnly: true }, { expert: 'peer', task: 'Read second.', readOnly: true },
  ] }, view.exec)
  assert.equal(receipt.kind, 'background')
  assert.ok(view.ctx.jobs.list('parent-a').some(job => job.id === receipt.jobId))
  assert.deepEqual(await view.read('child-a'), { ...entry, jobId: receipt.jobId })
  assert.deepEqual(await view.read('child-b'), { ...entry, childId: 'child-b', file: 'actual-peer.md', name: 'peer', jobId: receipt.jobId })
})

// Paused streams must remove revoked metadata without waiting for another expert commit.
test('watch responds to current grant revocation and stops on peer disconnect', { timeout: 5000 }, async t => {
  const { ctx, service } = await fixture(t)
  await service.bind(entry)
  const held = new Set(['parent-a', 'child-a'])
  ctx.remoteAccess.registerPolicy('identity-reader', { bindings: () => [...held].map(id => ({
    role: { name: 'reader', resource: 'session', actions: ['expertIdentity/read', 'expertIdentity/watch'] }, resource: { kind: 'session', id },
  })) })
  const peer = new Peer(ctx, { principal: { kind: 'identity-reader' } })
  const stream = await ctx.typertGateway.stream({ peer, namespace: 'expertIdentity', method: 'watch', args: { parentSessionId: 'parent-a' } })
  const iterator = stream[Symbol.asyncIterator]()
  assert.deepEqual((await iterator.next()).value, { entries: [entry] })
  const change = iterator.next()
  held.delete('child-a')
  ctx.remoteAccess.invalidate(peer.principal)
  assert.deepEqual((await change).value, { entries: [] })
  const disconnected = iterator.next()
  await peer.dispose()
  await assert.rejects(disconnected, { code: 'gateway/cancelled' })
})

// A legacy receipt without dispose still needs its actual child stopped when persistence fails.
test('a one-shot failed binding interrupts the concrete child when its legacy receipt has no disposer', async t => {
  const view = await summonFixture(t)
  delete view.host.subagents.startActivation
  let interrupted
  view.host.subagents.start = async () => ({ id: 'child-a', result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: 'Read complete.' }] }) })
  // Re-register selects the legacy API while retaining the one root identity service.
  registerExpertTools(view.host, { dst: view.root, autoClaim: false, autoClaimCwd: view.root, getExpertContentImpl: () => ({ content: 'Read.' }), profilesPaths: { homePath: join(view.root, 'none'), projectPath: join(view.root, 'none2') } })
  view.host.subagents.interrupt = id => { interrupted = id }
  t.mock.method(view.service, 'bind', async () => { throw new Error('disk unavailable') })
  await assert.rejects(view.tools.get('summon_expert').execute({ expert: 'reader', task: 'Read.', readOnly: true }, view.exec), /binding failed/u)
  assert.equal(interrupted, 'child-a')
})

test('cancellation after admission keeps its committed creation identity', async t => {
  const view = await summonFixture(t)
  const control = new AbortController()
  view.exec.signal = control.signal
  let finish
  const result = new Promise(resolve => { finish = resolve })
  view.host.subagents.startActivation = async () => ({ childId: 'child-a', result, dispose: async () => { finish({ stopReason: 'aborted', output: [] }) } })
  const committed = new Promise(resolve => {
    view.ctx.on('domain/changed', change => { if (change.domain === 'bailan_expert_identity') resolve() })
  })
  const running = view.tools.get('summon_expert').execute({ expert: 'reader', task: 'Read.', readOnly: true }, view.exec)
  await committed
  control.abort()
  await assert.rejects(running, /取消|aborted/u)
  assert.deepEqual(await view.read('child-a'), entry)
})

test('a real local spawn receipt survives child teardown and is read through the Loader gateway', { timeout: 10000 }, async t => {
  const { ctx, service, root, peer } = await fixture(t, undefined, true)
  const adapter = new MockAdapter([textResponse('Actual child answer.')])
  ctx.llm.registerAdapter(['identity-test'], adapter)
  const parent = await ctx.agentLoop.create('real-parent', { provider: 'identity-test', model: 'test' }, { cwd: root })
  const receipt = await ctx.subagents.startActivation({ provider: 'spawn', label: 'display label is not identity', delivery: 'caller', signal: signal(), request: { parent, prompt: [{ type: 'text', text: 'Read.' }], cwd: root } })
  const actual = { ...entry, parentId: parent.id, childId: receipt.childId }
  await service.bind(actual)
  assert.equal((await receipt.result).stopReason, 'completed')
  await receipt.dispose()
  assert.equal(ctx.agents.get(receipt.childId), undefined)
  const saved = await ctx.typertGateway.invoke({ peer, namespace: 'expertIdentity', method: 'read', args: { childSessionId: receipt.childId } })
  assert.deepEqual(saved, actual)
  assert.equal(adapter.requests.length, 1)
})

test('same-child retries are idempotent, conflicting concurrent identity is rejected, and snapshots do not alias callers', async t => {
  const { ctx, service, read } = await fixture(t)
  let commits = 0
  ctx.on('domain/changed', change => { if (change.domain === 'bailan_expert_identity') commits++ })
  const supplied = { ...entry }
  const binding = service.bind(supplied)
  supplied.name = 'changed after invocation'
  await binding
  await Promise.all([service.bind({ ...entry }), service.bind({ ...entry })])
  const races = await Promise.allSettled([service.bind(entry), service.bind({ ...entry, source: 'different-source' })])
  assert.equal(races[0].status, 'fulfilled')
  assert.equal(races[1].status, 'rejected')
  assert.equal(races[1].reason.code, 'expert-identity/conflict')
  assert.equal(commits, 1)
  assert.deepEqual(await read('child-a'), entry)
})

test('the actual file-layer definition overrides the roster and persists its authoritative filename and path', async t => {
  const view = await summonFixture(t)
  const directory = join(view.root, '.dsh', 'experts')
  await mkdir(directory, { recursive: true })
  const path = join(directory, 'not-the-query.md')
  await writeFile(path, '---\nname: reader\ntitle: Actual project reader\n---\nRead the project.\n')
  await view.tools.get('summon_expert').execute({ expert: 'reader', task: 'Read.', readOnly: true }, view.exec)
  await writeFile(path, '---\nname: renamed\ntitle: Later title\n---\nEdited.\n')
  assert.deepEqual(await view.read('child-a'), { ...entry, source: '.file-layer', file: 'not-the-query.md', title: 'Actual project reader', layer: 'project', path })
})

test('roster alias and nullable definition fields never become the query identity', async t => {
  const view = await summonFixture(t)
  const aliases = join(view.root, 'skills', 'expert-orchestration')
  await mkdir(aliases, { recursive: true })
  await writeFile(join(aliases, 'roster-aliases.json'), JSON.stringify({ aliases: { 'friendly alias': { source: 'bundled-core', path: 'actual-reader.md' } } }))
  await writeFile(join(view.root, 'expert-sources', 'merged', 'roster.json'), JSON.stringify({ core: [{ file: 'actual-reader.md' }] }))
  await view.tools.get('summon_expert').execute({ expert: 'friendly alias', task: 'Read.', readOnly: true }, view.exec)
  assert.deepEqual(await view.read('child-a'), { ...entry, name: null })
})

test('current hosts refuse a missing identity service before activation, while receipts without child IDs remain unknown', async t => {
  const view = await summonFixture(t)
  let started = false
  const realGet = view.host.get
  view.host.get = name => name === 'expertIdentity' ? undefined : realGet(name)
  view.host.subagents.startActivation = async () => { started = true; return {} }
  await assert.rejects(view.tools.get('summon_expert').execute({ expert: 'reader', task: 'Read.', readOnly: true }, view.exec), /identity service is unavailable/u)
  assert.equal(started, false)
  delete view.host.subagents.startActivation
  view.host.subagents.start = async () => ({ result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: 'Legacy answer.' }] }) })
  registerExpertTools(view.host, { dst: view.root, autoClaim: false, autoClaimCwd: view.root, getExpertContentImpl: () => ({ content: 'Read.' }) })
  const result = await view.tools.get('summon_expert').execute({ expert: 'reader', task: 'Read.', readOnly: true }, view.exec)
  assert.equal(result.answer, 'Legacy answer.')
  assert.equal(await view.read('child-a'), null)
})

test('cross-parent binding is rejected before persistence and cannot leak another workspace', async t => {
  const { ctx, service, read } = await fixture(t)
  ctx.sessions.create('foreign-parent', { meta: { cwd: join(process.cwd(), 'foreign-workspace') } })
  await assert.rejects(service.bind({ ...entry, parentId: 'foreign-parent' }), { code: 'expert-identity/association' })
  assert.equal(await read('child-a'), null)
  assert.equal(existsSync(join(process.cwd(), 'foreign-workspace', 'bailan_expert_identity.json')), false)
})

for (const corruption of ['future-version', 'malformed-entry', 'foreign-key']) {
  test(`stored ${corruption} refuses reopening without altering committed bytes`, async t => {
    const first = await fixture(t)
    await first.service.bind(entry)
    await first.ctx.fiber.dispose()
    const path = join(first.root, 'bailan_expert_identity.json')
    const document = JSON.parse(await readFile(path, 'utf8'))
    if (corruption === 'future-version') document.unit.version = 2
    else if (corruption === 'malformed-entry') document.tables.entries['child-a'].entry.name = 42
    else document.tables.entries['wrong-child'] = document.tables.entries['child-a']
    const bytes = JSON.stringify(document) + '\n'
    await writeFile(path, bytes)
    await assert.rejects(fixture(t, first.root))
    assert.equal(await readFile(path, 'utf8'), bytes)
  })
}
