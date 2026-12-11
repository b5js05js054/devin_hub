import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const clientUrl = new URL('../lib/client.js', import.meta.url)
const require = createRequire(import.meta.url)
let client
runInNewContext(readFileSync(clientUrl, 'utf8'), {
  window: { __ModuleLoader__: { load({ factory }) { client = factory(require) } } },
}, { filename: fileURLToPath(clientUrl) })

const entry = {
  parentId: 'parent', childId: 'child', source: '.file-layer', file: 'reviewer.md',
  name: 'Reviewer', title: 'Review expert', layer: 'project', path: '/project/.agents/reviewer.md',
  callId: 'call-1', rootCallId: 'root-1', jobId: 'job-1',
}

test('mounts independent expertIdentity watch/read descriptors with validated complete payloads', () => {
  const rows = client.TYPERT_REMOTE.descriptors.filter(row => row.namespace === 'expertIdentity')
  assert.equal(rows.length, 2, 'the bundled client must mount the independent identity namespace')
  const watch = rows.find(row => row.method === 'watch')
  const read = rows.find(row => row.method === 'read')
  assert.equal(watch.mode, 'stream')
  assert.equal(read.mode, undefined)
  assert.equal(watch.parameters[0].wire, 'parentSessionId')
  assert.equal(read.parameters[0].wire, 'childSessionId')
  for (const row of rows) {
    assert.equal(row.invocation.kind, 'direct')
    assert.equal(row.cancellation.parameter, 'signal')
    assert.equal(row.result.mode, 'strict')
    assert.throws(() => row.parameters[0].codec.create().parse(''))
    assert.throws(() => row.parameters[0].codec.create().parse(42))
  }
  for (const schema of [watch.result.schema, watch.result.create()]) {
    assert.equal(schema.parse({ entries: [entry] }).entries[0].childId, 'child')
    assert.equal(schema.parse({ entries: [] }).entries.length, 0)
    for (const bad of [null, {}, { entries: null }, { entries: [{ ...entry, parentId: 3 }] },
      { entries: [{ ...entry, source: null }] }, { entries: [{ ...entry, title: 7 }] },
      { entries: [{ ...entry, jobId: false }] }]) assert.throws(() => schema.parse(bad))
  }
  for (const schema of [read.result.schema, read.result.create(), { parse: read.result.decode }]) {
    assert.equal(schema.parse(null), null)
    assert.equal(schema.parse(entry).source, '.file-layer')
    assert.equal(schema.parse({ ...entry, source: 'installed-source', name: null, title: null }).name, null)
    assert.throws(() => schema.parse({ ...entry, childId: '' }))
    assert.throws(() => schema.parse({ ...entry, name: undefined }))
    assert.throws(() => schema.parse({ ...entry, childId: entry.parentId }))
    assert.throws(() => schema.parse({ ...entry, jobId: null }))
    assert.throws(() => schema.parse({ ...entry, membership: 'teammate' }))
  }
})

test('registers the identity Factory and resource as reversible effects', async () => {
  const effects = []
  const factories = new Map()
  const providers = new Map()
  let removed = false
  let unmounted = false
  const ctx = {
    effect(run) { const dispose = run(); effects.push(dispose); return dispose },
    inject() {},
    slots: {
      inject() {},
      registerFactory(options, component) {
        factories.set(options.name, { options, component })
        return () => factories.delete(options.name)
      },
    },
    resources: { register(provider) {
      providers.set(provider.protocol, provider)
      return () => providers.delete(provider.protocol)
    } },
    locale: { register() { return () => {} }, bind() { return key => key } },
    remote: { $mount: async () => () => { unmounted = true } },
    get(name) { return name === 'remote.expertIdentity' ? {} : {} },
  }
  let bundled
  runInNewContext(readFileSync(clientUrl, 'utf8'), {
    window: { __ModuleLoader__: { load({ factory }) { bundled = factory(require) } } },
    document: { head: { appendChild() {} }, createElement() { return { dataset: {}, remove() { removed = true } } } },
  })
  const dispose = await bundled.apply(ctx)
  const registration = factories.get('delegation.identity')
  assert.ok(registration, 'the provider must contribute the shared Factory')
  assert.equal(registration.options.scope, 'session')
  assert.equal(typeof registration.component, 'function')
  assert.equal(registration.options.locale, 'delegation-identity')
  assert.ok(providers.get('expert-identity'), 'identity reads must use the shared resource model')
  for (const effect of effects.reverse()) effect?.()
  dispose()
  assert.equal(factories.size, 0)
  assert.equal(providers.size, 0)
  assert.equal(removed, true)
  assert.equal(unmounted, true)
})
