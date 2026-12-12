/** Persist custom MCP entries through the current profile's configuration editor; never edit standalone connections. */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import Manager from '@deepseek-ai/dsh-mcp-manager'
import type {} from '@deepseek-ai/dsh-config-editor'
import type {} from '@deepseek-ai/dsh-app-boot'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { entryFromDraft, entryRefs, holdsExpression, replaceServer, serverRevision, validateDraft } from './server-form.ts'
import type { CustomServersList, ServerDraft } from './types.ts'
export type * from './types.ts'

declare module '@deepseek-ai/cordis' { interface Context { connectors: Connectors } }

function dictionary(value: unknown): Record<string, JsonValue> {
  if (value === undefined) return {}
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('MCP servers must be a dictionary')
  return value as Record<string, JsonValue>
}
function revision(servers: Record<string, JsonValue>): string { return createHash('sha256').update(serverRevision(servers)).digest('hex') }

/** Owns serialized edits to one manager dictionary; the manager itself owns runtime lifecycle. */
export default class Connectors extends TypertRemoteService {
  private readonly host: Context
  private readonly lifetime = new AbortController()
  private readonly listeners = new Set<() => void>()
  private tail: Promise<unknown> = Promise.resolve()
  constructor(ctx: Context) {
    super(ctx, 'connectors')
    this.host = ctx
    ctx.on('loader/volatile-update', () => this.changed())
    ctx.on('app-boot/config-reload', () => this.changed())
    ctx.effect(() => () => { this.lifetime.abort(); this.changed() })
  }

  /** Read editable manager entries without credentials or connecting. @returns list revision and disabled/enabled state, or unavailable when no unique editable manager exists. */
  @Remote
  listServers(): CustomServersList {
    this.checkOwner()
    const target = this.target()
    if (target === undefined) return { available: false }
    const servers = dictionary(target.entry.options.config?.servers)
    return { available: true, revision: revision(servers), servers: Object.entries(servers).map(([name, value]) => {
      const raw = dictionary(value)
      const sensitive = Object.values(dictionary(raw.headers)).some(value => typeof value === 'string' && !value.includes('${credential:'))
        || Object.values(dictionary(raw.env)).some(value => typeof value === 'string' && !value.includes('${credential:'))
      return { id: name, name, state: raw.enabled === false ? 'off' : 'on', inherited: false,
        ...holdsExpression(raw) || sensitive ? {} : { raw },
      }
    }) }
  }

  /** Observe full persisted lists. @param signal - caller lifetime. @returns current list and committed changes. */
  @Remote({ mode: 'stream' })
  async *watchServers(signal: AbortSignal): AsyncIterable<CustomServersList> {
    this.checkOwner()
    const ended = AbortSignal.any([signal, this.lifetime.signal])
    let dirty = true
    let wake = Promise.withResolvers<void>()
    const notify = () => { dirty = true; wake.resolve() }
    this.listeners.add(notify)
    ended.addEventListener('abort', notify, { once: true })
    try {
      while (!ended.aborted) {
        if (!dirty) await wake.promise
        if (ended.aborted) return
        dirty = false; wake = Promise.withResolvers<void>()
        yield this.listServers()
      }
    } finally { this.listeners.delete(notify); ended.removeEventListener('abort', notify) }
  }

  /** Save without connecting a new entry. @param draft - validated form values. @param expected - observed dictionary revision. @param id - existing key; omitted creates a disabled entry. */
  @Remote
  saveServer(draft: ServerDraft, expected: string, id?: string): Promise<void> {
    this.checkOwner()
    return this.serial(async () => {
      const target = this.requiredTarget()
      let secrets: readonly { ref: string; value: string }[] = []
      await target.editor.edit(target.entry, current => {
        const servers = dictionary(current.servers)
        this.assertRevision(servers, expected)
        const previous = id === undefined ? undefined : dictionary(servers[id])
        if (id !== undefined && (!Object.hasOwn(servers, id) || id !== draft.name || holdsExpression(previous))) throw new Error('MCP server cannot be edited or renamed')
        const others = Object.keys(servers).filter(name => name !== id)
        const problems = validateDraft(draft, others, previous)
        if (problems.length) throw new Error('MCP server form refused: ' + problems.join(', '))
        const allowed = new Set(previous === undefined ? [] : entryRefs(previous))
        const named = [...draft.headers, ...draft.env].map(row => row.ref).concat(draft.tokenRef)
        if (named.some(ref => ref !== undefined && !allowed.has(ref))) throw new Error('MCP server may not take over another credential reference')
        const converted = entryFromDraft(draft, previous)
        secrets = converted.secrets
        const { serverName: _serverName, ...entry } = converted.entry
        const foreign = new Set(others.flatMap(name => entryRefs(dictionary(servers[name]))))
        if (secrets.some(secret => foreign.has(secret.ref))) throw new Error('MCP server secret reference is shared by another entry')
        return { ...current, servers: replaceServer(servers, serverRevision(servers), draft.name, { ...entry, enabled: previous?.enabled ?? false }) }
      })
      if (secrets.length) {
        const credentials = this.host.get('credentials')
        if (credentials === undefined) throw new Error('MCP server saved but credentials unavailable; server remains waiting for credentials')
        for (const secret of secrets) await credentials.set(credentialRef(secret.ref), secret.value)
      }
    })
  }

  /** Remove only one dictionary entry; credentials are retained. @param id - server key. @param expected - observed revision. */
  @Remote
  removeServer(id: string, expected: string): Promise<void> {
    this.checkOwner()
    return this.changeServer(id, expected, () => undefined)
  }

  /** Persist an explicit switch without replacing sibling entries. @param id - server key. @param enabled - desired runtime intent. @param expected - observed revision. */
  @Remote
  setServerEnabled(id: string, enabled: boolean, expected: string): Promise<void> {
    this.checkOwner()
    return this.changeServer(id, expected, raw => ({ ...raw, enabled }))
  }

  private changeServer(id: string, expected: string, change: (raw: Record<string, JsonValue>) => JsonValue | undefined): Promise<void> {
    return this.serial(async () => {
      const target = this.requiredTarget()
      await target.editor.edit(target.entry, current => {
        const servers = dictionary(current.servers)
        this.assertRevision(servers, expected)
        if (!Object.hasOwn(servers, id)) throw new Error('MCP server no longer exists')
        return { ...current, servers: replaceServer(servers, serverRevision(servers), id, change(dictionary(servers[id]))) }
      })
    })
  }
  private target() {
    const editor = this.host.get('configEditor')
    if (editor === undefined) return undefined
    const rows = editor.configuration().filter(row => row.entry.fiber?.runtime?.Config === Manager.Config)
    return rows.length === 1 ? { editor, entry: rows[0]!.entry } : undefined
  }
  private requiredTarget() {
    const target = this.target()
    if (target === undefined) throw new Error('Custom MCP editing requires exactly one active profile-owned MCP manager')
    return target
  }
  private assertRevision(servers: Record<string, JsonValue>, expected: string): void { if (revision(servers) !== expected) throw new Error('MCP server configuration changed; reload before saving') }
  private checkOwner(): void { if (principalOf(this.ctx.invocation) !== undefined) throw new RemoteError('gateway/bad-request', 'owner-required', {}) }
  private serial(run: () => Promise<void>): Promise<void> { const task = this.tail.then(run).finally(() => this.changed()); this.tail = task.catch(() => undefined); return task }
  private changed(): void { for (const listener of this.listeners) listener() }
}
