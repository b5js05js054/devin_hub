/** Provider-owned creation identities; independent of Session event and descriptor formats. */
import { Service } from '@deepseek-ai/cordis'
import { TypertRemoteService, Remote, RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

const id = z.string().min(1)
/** Exact resolved expert and issued execution identities, validated on durable reads. */
export const expertIdentityEntrySchema = z.object({
  parentId: id, childId: id, source: id, file: id, name: z.string().nullable(), title: z.string().nullable(),
  layer: id.optional(), path: id.optional(), callId: id.optional(), rootCallId: id.optional(), jobId: id.optional(),
}).strict().refine(value => value.parentId !== value.childId, 'an expert cannot be its own parent')
const witnessSchema = z.object({
  id, version: z.number().int().nonnegative(), createdAt: z.number().int().nonnegative(),
  cwd: z.string().optional(), parentSession: id.optional(), isSeeded: z.boolean(), origin: z.literal('subagent').optional(),
}).strict()
const recordSchema = z.object({
  entry: expertIdentityEntrySchema, parent: witnessSchema, child: witnessSchema.nullable(),
}).strict().refine(value => value.entry.parentId === value.parent.id
  && (value.child === null || (value.entry.childId === value.child.id && value.child.parentSession === value.parent.id
    && value.child.origin === 'subagent')), 'stored Session association does not match its entry')

/** Authoritative version 1 records reject corruption and unsupported versions, without rewriting them. */
export const expertIdentityDomainSpec = defineDomain({
  name: 'bailan_expert_identity', version: 1, tables: { entries: domainTable(recordSchema) },
})

function failure(code, message, details = {}, cause) {
  return new RemoteError(`expert-identity/${code}`, message, details, cause === undefined ? undefined : { cause })
}

function witness(header) {
  const { id, version, createdAt, cwd, parentSession, isSeeded, origin } = header
  return witnessSchema.parse({ id, version, createdAt, isSeeded,
    ...(cwd === undefined ? {} : { cwd }), ...(parentSession === undefined ? {} : { parentSession }),
    ...(origin === undefined ? {} : { origin }) })
}

/** One root service owns the domain and its lifetime; tools call bind, clients only read/watch. */
export class ExpertIdentityService extends TypertRemoteService {
  static inject = ['storage', 'storageDomain', 'sessions', 'remoteAccess']

  constructor(ctx) {
    super(ctx, 'expertIdentity')
    this.chain = Promise.resolve()
    this.closing = false
    this.lifetime = new AbortController()
    this.followers = new Set()
  }

  async [Service.init]() {
    const domain = await this.ctx.storage.domain.open(expertIdentityDomainSpec)
    this.table = domain.table('entries')
    this.ctx.on('domain/changed', change => {
      if (change.domain === expertIdentityDomainSpec.name) {
        for (const wake of this.followers) wake(change.value?.entry?.parentId)
      }
    })
    this.ctx.effect(() => async () => {
      this.closing = true
      this.lifetime.abort()
      await this.chain
      await domain.close()
    }, 'expertIdentity.domain')
    for (const [key, record] of this.table.entries()) {
      if (key !== record.entry.childId) throw failure('association', 'Stored expert key differs from its child identity', { childId: key })
    }
  }

  /**
   * Commit one creation snapshot, after the exact receipt and before tool completion.
   * @param entry - resolved definition and issued parent/child/call/job identities.
   * @returns durability completion; an equal retry is a no-op, conflicting retries reject.
   */
  bind(entry) {
    if (this.closing) return Promise.reject(failure('unavailable', 'Expert identity service is closing'))
    const captured = Object.freeze(expertIdentityEntrySchema.parse(entry))
    const result = this.chain.then(async () => {
      const previous = this.table.get(captured.childId)
      if (previous !== undefined) {
        if (!equalEntry(previous.entry, captured)) throw failure('conflict', 'Expert identity is already bound to a different creation', { childId: captured.childId })
        return
      }
      const parent = await this.header(captured.parentId)
      const child = await this.header(captured.childId)
      if (parent === undefined || (child === undefined
        ? !await this.externalChild(captured.parentId, captured.childId)
        : child.parentSession !== captured.parentId || child.origin !== 'subagent')) {
        throw failure('association', 'Cannot verify the issued child belongs to its actual parent', { childId: captured.childId })
      }
      await this.table.put(captured.childId, recordSchema.parse({ entry: captured, parent: witness(parent), child: child === undefined ? null : witness(child) }))
    })
    this.chain = result.then(() => {}, () => {})
    return result
  }

  /**
   * Read a creation snapshot after checking both resources and the stored Session association.
   * @param childSessionId - concrete child identity; labels and presets are never consulted.
   * @param signal - call cancellation.
   * @returns the immutable snapshot, or null for unknown, missing or replaced Sessions.
   */
  async read(childSessionId, signal) {
    signal.throwIfAborted()
    id.parse(childSessionId)
    this.requireAccess(childSessionId)
    const record = this.table.get(childSessionId)
    if (record === undefined) return null
    this.requireAccess(record.entry.parentId)
    const matches = await this.matches(record, signal)
    this.requireAccess(childSessionId)
    this.requireAccess(record.entry.parentId)
    return matches ? Object.freeze({ ...record.entry }) : null
  }

  /**
   * Follow complete allowed snapshots, coalescing commits while a consumer is paused.
   * @param parentSessionId - actual direct parent to observe.
   * @param signal - disconnect cancellation; service unload also ends the generation.
   * @returns an initial complete snapshot followed by post-commit snapshots.
   */
  async *watch(parentSessionId, signal) {
    signal.throwIfAborted()
    id.parse(parentSessionId)
    this.requireAccess(parentSessionId)
    const controller = new AbortController()
    const generation = AbortSignal.any([signal, this.lifetime.signal, controller.signal])
    let dirty = true
    let resume
    const wake = parentId => {
      if (parentId !== undefined && parentId !== parentSessionId) return
      dirty = true
      resume?.()
    }
    this.followers.add(wake)
    const onAbort = () => wake()
    generation.addEventListener('abort', onAbort, { once: true })
    let accessFailure
    const principal = this.ctx.invocation?.peer.principal
    const access = principal !== undefined && principal.kind !== 'owner' ? (async () => {
      try {
        let baseline = true
        for await (const frame of this.ctx.remoteAccess.follow(generation)) {
          void frame
          if (baseline) baseline = false
          else wake()
        }
      } catch (error) {
        if (!generation.aborted) { accessFailure = error; wake() }
      }
    })() : Promise.resolve()
    try {
      while (!generation.aborted) {
        if (!dirty) await new Promise(resolve => { resume = resolve; if (generation.aborted) resolve() })
        if (generation.aborted) return
        if (accessFailure) throw accessFailure
        dirty = false
        resume = undefined
        this.requireAccess(parentSessionId)
        const entries = []
        for (const [, record] of this.table.entries()) {
          if (record.entry.parentId !== parentSessionId) continue
          if (!this.ctx.remoteAccess.allows({ kind: 'session', id: record.entry.childId })) continue
          if (!await this.matches(record, generation)) continue
          if (this.ctx.remoteAccess.allows({ kind: 'session', id: record.entry.childId })) entries.push(Object.freeze({ ...record.entry }))
        }
        this.requireAccess(parentSessionId)
        if (!generation.aborted) yield { entries: Object.freeze(entries.filter(entry => this.ctx.remoteAccess.allows({ kind: 'session', id: entry.childId }))) }
      }
    } finally {
      controller.abort()
      generation.removeEventListener('abort', onAbort)
      this.followers.delete(wake)
      await access
    }
  }

  async header(sessionId, signal) {
    signal?.throwIfAborted()
    const live = this.ctx.sessions.get(sessionId)
    if (live !== undefined) return live.header
    const persistence = this.ctx.get('sessionPersistence')
    if (persistence === undefined) return undefined
    return (await persistence.stat(sessionId, { signal }))?.header
  }

  async externalChild(parentId, childId, signal) {
    const query = this.ctx.get('sessionQuery')
    if (query === undefined) throw failure('unavailable', 'Session query is required to verify an external expert child')
    const source = await query.observeSession(parentId, { signal, projectionMode: 'none' })
    try {
      return source.events.slice(source.inheritedEventCount).some(event => event.type === 'subagent/catalog'
        && event.data.childId === childId && event.data.mode === 'external')
    } finally { source[Symbol.dispose]() }
  }

  async matches(record, signal) {
    const parent = await this.header(record.entry.parentId, signal)
    if (parent === undefined || !sameWitness(parent, record.parent)) return false
    const child = await this.header(record.entry.childId, signal)
    signal.throwIfAborted()
    if (record.child !== null) return child !== undefined && sameWitness(child, record.child)
    return child === undefined && await this.externalChild(record.entry.parentId, record.entry.childId, signal)
  }

  requireAccess(sessionId) {
    if (!this.ctx.remoteAccess.allows({ kind: 'session', id: sessionId })) {
      throw failure('access-denied', 'Expert identity requires access to both parent and child Sessions')
    }
  }
}

function sameWitness(header, saved) {
  const current = witness(header)
  return Object.keys(witnessSchema.shape).every(key => current[key] === saved[key])
}

function equalEntry(left, right) {
  return Object.keys({ ...left, ...right }).every(key => left[key] === right[key])
}

function mark(method, options) {
  const initializers = []
  Remote(options)(ExpertIdentityService.prototype[method], {
    name: method, private: false, static: false, addInitializer(fn) { initializers.push(fn) },
  })
  const receiver = Object.create(ExpertIdentityService.prototype)
  for (const initialize of initializers) initialize.call(receiver)
}
mark('read', { resources: { session: childSessionId => childSessionId } })
mark('watch', { mode: 'stream', resources: { session: parentSessionId => parentSessionId } })

export default ExpertIdentityService
