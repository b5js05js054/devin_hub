/** Central MCP fleet: configuration and plugin registrations share one serialized mount lifecycle. */
import { Service, type Context, type Volatile, type VolatileSnapshot } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { McpClientHost } from '@deepseek-ai/dsh-mcp-client'
import { parseCredentialKey } from '@deepseek-ai/dsh-credentials'
import type { Config as ClientConfig, McpServerInstance, McpProbeOptions, McpProbeResult, McpOAuthAuthorization, McpOAuthAttemptId, McpOAuthAttemptView } from '@deepseek-ai/dsh-mcp-client'
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { ServerEntrySchema } from './entry.ts'
import type { McpManagedServerEntry, McpServerRegistration } from './entry.ts'
import type { McpManagedServerStatus, McpManagedServerView } from './types.ts'
export type { McpManagedServerEntry, McpServerRegistration } from './entry.ts'
export type { McpManagedServerStatus, McpManagedServerView } from './types.ts'

/** Live server dictionary persisted by the owning Loader settings entry. */
export interface Config { servers: Volatile<Record<string, McpManagedServerEntry>> }
type Entry = VolatileSnapshot<McpManagedServerEntry>
interface RecordOwner { entry: Entry; oauth?: McpOAuthAuthorization; instance?: McpServerInstance; detach?: () => void; retired: boolean; probes: Map<AbortController, Promise<McpProbeResult>> }
declare module '@deepseek-ai/cordis' { interface Context { mcpManager: McpServerManager } }

/** Owns managed child instances; old standalone MCP rows remain independent and unchanged. */
export default class McpServerManager extends TypertRemoteService {
  static inject = ['tools']
  static Config = z.object({ servers: z.dict(ServerEntrySchema).default({}).volatile() })
  private readonly host: McpClientHost
  private readonly owner: Context
  private readonly registered = new Map<string, Entry>()
  private readonly instances = new Map<string, RecordOwner>()
  private readonly statuses = new Map<string, McpManagedServerStatus>()
  private readonly listeners = new Set<() => void>()
  private readonly lifetime = new AbortController()
  private tail: Promise<unknown> = Promise.resolve()
  private stopped = false

  constructor(ctx: Context, readonly config: Config) {
    super(ctx, 'mcpManager')
    this.owner = ctx
    this.host = new McpClientHost(ctx)
    this.validate(this.entries())
  }

  protected *[Service.init](): Generator<() => Promise<void> | void, void, void> {
    yield async () => {
      this.stopped = true
      this.lifetime.abort()
      for (const record of this.instances.values()) this.retire(record)
      await this.tail
      for (const [name, record] of this.instances) await this.close(name, record)
    }
    this.owner.on('loader/volatile-update', () => { void this.reconcile().catch(error => this.owner.logger.error(error)) })
    this.owner.on('internal/config', (fiber, next) => {
      const value = next()
      if (fiber === this.owner.fiber) {
        const parsed = McpServerManager.Config(value as { servers?: Record<string, McpManagedServerEntry> })
        this.validate({ ...parsed.servers.get(), ...Object.fromEntries(this.registered) })
      }
      return value
    })
    void this.owner.fiber.await().then(() => this.reconcile()).catch(error => this.owner.logger.error(error))
  }

  /** Read secret-free runtime status without mounting or probing. @returns current configured and registered servers. */
  list(): McpManagedServerView[] {
    return Object.entries(this.entries()).map(([name, entry]) => ({ name, configured: true,
      status: this.statuses.get(name) ?? (entry.enabled ? { state: 'connecting', attempt: 0 } : { state: 'disabled' }),
      ...this.instances.get(name)?.oauth?.current() === undefined ? {} : { authorization: this.instances.get(name)!.oauth!.current()! },
    }))
  }

  /**
   * Contribute one enabled server owned by the caller's Cordis effect.
   * @param name - unique stable tool namespace.
   * @param input - transport settings before defaults.
   * @returns idempotent withdrawal; caller disposal waits for the child shutdown.
   */
  register(name: string, input: McpServerRegistration): () => void {
    const entry = ServerEntrySchema({ ...input, enabled: true })
    const dispose = this.ctx.effect(() => {
      if (this.stopped || Object.hasOwn(this.entries(), name)) throw new Error(`MCP server ${name} is already registered or manager is stopped`)
      this.validate({ ...this.entries(), [name]: entry })
      this.registered.set(name, entry)
      void this.reconcile().catch(error => this.owner.logger.error(error))
      return async () => { this.registered.delete(name); if (!this.stopped) await this.reconcile() }
    }, 'mcp-manager: server registration')
    return () => void dispose()
  }

  /**
   * Follow full runtime lists until caller or service disposal.
   * @param signal - observation lifetime.
   * @returns initial list followed by coalesced status updates.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<McpManagedServerView[]> {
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
        dirty = false
        wake = Promise.withResolvers<void>()
        yield this.list()
      }
    } finally { this.listeners.delete(notify); ended.removeEventListener('abort', notify) }
  }

  /**
   * Restart one configured server only after confirmed previous cleanup.
   * @param name - existing configured or contributed namespace.
   */
  @Remote
  restart(name: string): Promise<void> {
    this.checkOwner()
    return this.enqueue(async () => {
      if (this.entries()[name] === undefined) throw new Error(`Unknown MCP server: ${name}`)
      const record = this.instances.get(name)
      if (record !== undefined) await this.close(name, record)
      this.mount(name, this.entries()[name]!)
    })
  }

  /**
   * Probe without adding tools, including a disabled entry.
   * @param name - configured namespace.
   * @param options - bounded external request and listing options.
   * @returns connection/listing and independent cleanup outcome.
   */
  probe(name: string, options?: McpProbeOptions): Promise<McpProbeResult> {
    const entry = this.entries()[name]
    if (entry === undefined || this.stopped) throw new Error(`MCP server unavailable: ${name}`)
    let record = this.instances.get(name)
    if (record === undefined) this.instances.set(name, record = { entry, retired: false, probes: new Map() })
    const controller = new AbortController()
    const task = this.host.probe(this.clientConfig(name, entry), { ...options,
      signal: AbortSignal.any([controller.signal, this.lifetime.signal, ...(options?.signal === undefined ? [] : [options.signal])]),
    }).finally(() => record.probes.delete(controller))
    record.probes.set(controller, task)
    return task
  }

  /** @param name - configured namespace. @param signal - caller cancellation. @returns non-registering probe outcome. */
  @Remote('probe')
  probeFromClient(name: string, signal: AbortSignal): Promise<McpProbeResult> { this.checkOwner(); return this.probe(name, { signal }) }

  /** Start browser consent explicitly, including for a disabled entry. @param name - OAuth server. @returns attempt progress, never credentials. */
  @Remote
  startAuthorization(name: string): Promise<McpOAuthAttemptView> {
    this.checkOwner()
    return this.enqueue(async () => {
      const record = this.currentRecord(name)
      const config = this.clientConfig(name, record.entry)
      if (config.transport !== 'streamable-http' || config.oauth === undefined) throw new Error('MCP OAuth is not configured for this server')
      record.oauth ??= this.host.authorization({ ...config, oauth: config.oauth }, () => {
        if (record.retired) return
        this.changed()
        if (record.oauth?.current()?.phase === 'authorized' && record.instance === undefined) {
          void this.enqueue(async () => {
            if (record.retired || !deepEqualJson(this.entries()[name], record.entry)) return
            const closure = await record.instance?.dispose()
            record.detach?.()
            if (closure !== undefined && (!closure.closeConfirmed || closure.cleanupError !== undefined)) {
              this.retire(record)
              this.statuses.set(name, { state: 'failed', reason: 'cleanup', result: closure })
              this.changed()
              throw new Error(`MCP server ${name} cleanup incomplete; restart Host`)
            }
            delete record.instance
            this.mount(name, record.entry)
          }).catch(error => this.owner.logger.error(error))
        }
      })
      return record.oauth.start()
    })
  }

  /** Cancel only the selected attempt. @param name - server. @param id - stale ids do not affect a successor. */
  @Remote
  async cancelAuthorization(name: string, id: McpOAuthAttemptId): Promise<void> {
    this.checkOwner()
    await this.instances.get(name)?.oauth?.cancel(id)
  }

  /** Stop consent and transport before deleting the grant. @param name - OAuth server; settings and client registration are preserved. */
  @Remote
  signOut(name: string): Promise<void> {
    this.checkOwner()
    return this.enqueue(async () => {
      const record = this.currentRecord(name)
      const oauth = record.entry.oauth
      if (oauth === undefined) throw new Error('MCP OAuth is not configured for this server')
      const credentials = this.owner.get('credentials')
      if (credentials === undefined) throw new Error('MCP OAuth requires a credentials provider')
      await this.close(name, record)
      if (!deepEqualJson(this.entries()[name], record.entry)) throw new Error('MCP server changed during sign-out; grant retained')
      try { await credentials.deleteRecord(parseCredentialKey(oauth.credentialKey)) }
      finally { this.mount(name, record.entry) }
    })
  }

  private currentRecord(name: string): RecordOwner {
    const entry = this.entries()[name]
    if (entry === undefined || this.stopped) throw new Error(`MCP server unavailable: ${name}`)
    let record = this.instances.get(name)
    if (record !== undefined && (record.retired || !deepEqualJson(record.entry, entry))) throw new Error('MCP server is changing; retry after reconciliation')
    if (record === undefined) this.instances.set(name, record = { entry, retired: false, probes: new Map() })
    return record
  }

  private checkOwner(): void {
    if (principalOf(this.ctx.invocation) !== undefined) throw new RemoteError('gateway/bad-request', 'owner-required', {})
  }
  private entries(): Record<string, Entry> { return { ...this.config.servers.get(), ...Object.fromEntries(this.registered) } }
  private validate(entries: Readonly<Record<string, Entry>>): void {
    const keys = new Set<string>()
    for (const [name, entry] of Object.entries(entries)) {
      this.clientConfig(name, entry)
      if (entry.oauth !== undefined) {
        if (entry.transport !== 'streamable-http') throw new Error(`servers.${name}: OAuth requires streamable-http`)
        parseCredentialKey(entry.oauth.credentialKey)
        if (keys.has(entry.oauth.credentialKey)) throw new Error(`servers.${name}: OAuth credentialKey is already assigned`)
        keys.add(entry.oauth.credentialKey)
      }
    }
  }
  private clientConfig(name: string, entry: Entry): ClientConfig {
    const shared = { serverName: name, toolLoading: entry.toolLoading, startupTimeoutMs: entry.startupTimeoutMs, expandTemplates: true,
      ...entry.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: entry.toolCallTimeoutMs },
      ...entry.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: entry.closeTimeoutMs },
      ...entry.reconnect === undefined ? {} : { reconnect: entry.reconnect },
    }
    return this.host.validate(entry.transport === 'stdio'
      ? { transport: 'stdio', command: entry.command, args: [...entry.args], env: { ...entry.env }, cwd: entry.cwd, ...shared }
      : { transport: 'streamable-http', url: entry.url, headers: { ...entry.headers }, ...entry.oauth === undefined ? {} : { oauth: entry.oauth }, ...shared }, ['servers', name])
  }
  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    const task = this.tail.then(() => { if (this.stopped) throw new Error('MCP manager disposed'); return run() })
    this.tail = task.then(() => undefined, () => undefined)
    return task
  }
  private reconcile(): Promise<void> {
    const entries = this.entries()
    for (const [name, record] of this.instances) {
      if (!deepEqualJson(entries[name], record.entry)) this.retire(record)
    }
    return this.enqueue(async () => {
      const current = this.entries()
      for (const [name, record] of this.instances) if (record.retired || !deepEqualJson(current[name], record.entry)) await this.close(name, record)
      for (const [name, entry] of Object.entries(current)) if (!this.instances.get(name)?.instance) this.mount(name, entry)
      this.changed()
    })
  }
  private mount(name: string, entry: Entry): void {
    let record = this.instances.get(name)
    if (record === undefined) record = { entry, retired: false, probes: new Map() }
    this.instances.set(name, record)
    if (!entry.enabled) { this.statuses.set(name, { state: 'disabled' }); this.changed(); return }
    const instance = this.host.mount(this.clientConfig(name, entry))
    record.instance = instance
    this.instances.set(name, record)
    void instance.ready.then(cell => {
      if (record.retired) return
      const publish = () => { if (!record.retired) { this.statuses.set(name, cell.current()); this.changed() } }
      record.detach = cell.onChange(publish)
      publish()
    }).catch(error => { if (!record.retired) { this.statuses.set(name, { state: 'failed', reason: 'load', lastError: String(error) }); this.changed() } })
  }
  private retire(record: RecordOwner): void {
    record.retired = true
    record.oauth?.retire()
    record.detach?.()
    for (const controller of record.probes.keys()) controller.abort()
  }
  private async close(name: string, record: RecordOwner): Promise<void> {
    this.retire(record)
    await Promise.allSettled([...record.probes.values()])
    const authorization = await record.oauth?.dispose()
    const connection = await record.instance?.dispose()
    const closure = authorization === undefined ? connection : connection === undefined ? authorization : {
      closeConfirmed: authorization.closeConfirmed && connection.closeConfirmed,
      ...authorization.cleanupError === undefined && connection.cleanupError === undefined ? {}
        : { cleanupError: [authorization.cleanupError, connection.cleanupError].filter(Boolean).join('; ') },
    }
    if (closure !== undefined && (!closure.closeConfirmed || closure.cleanupError !== undefined)) {
      this.statuses.set(name, { state: 'failed', reason: 'cleanup', result: closure }); this.changed()
      throw new Error(`MCP server ${name} cleanup incomplete; restart Host`)
    }
    this.instances.delete(name)
    this.statuses.delete(name)
  }
  private changed(): void {
    for (const notify of this.listeners) {
      try { notify() } catch (error) { this.owner.logger.warn(error) }
    }
    for (const [name, view] of this.list().map(view => [view.name, view] as const)) {
      void this.owner.parallel('mcp-manager/status', name, view.status).catch(error => this.owner.logger.warn(error))
    }
  }
}
