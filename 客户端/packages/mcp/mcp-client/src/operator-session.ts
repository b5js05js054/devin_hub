/** Per-generation user actions. Remote content reaches a conversation only through a consumed preview. */
import { randomUUID } from 'node:crypto'
import { Client, specTypeSchemas, type McpSubscription } from '@modelcontextprotocol/client'
import { OperatorInput } from './operator-input.ts'
import type { McpPrompt, McpPreview } from './types.ts'

const MAX_TEXT_BYTES = 64 * 1024

function bounded(value: string, limit = MAX_TEXT_BYTES) {
  if (Buffer.byteLength(value) > limit) throw new Error('content-too-large')
  return value
}

/** UI-facing interactions and transient state for a single SDK session. */
export class OperatorSession {
  /** The SDK client for the current negotiated transport. */
  readonly client: Client
  /** Per-connection root declaration and pending operator question. */
  readonly input: OperatorInput
  /** Template catalog revision that invalidates earlier previews. */
  revision = 0
  private previewValue: McpPreview | undefined
  private watch: { uri: string; updates: number; stream?: McpSubscription } | undefined
  private changingWatch = false
  private taskIds = new Set<string>()

  /** Task commands advertised for the negotiated protocol revision. */
  get taskSupport() {
    const caps = this.client.getServerCapabilities()?.tasks
    const supported = this.client.getNegotiatedProtocolVersion() === '2025-11-25'
    return { taskList: supported && !!caps?.list, taskCancel: supported && !!caps?.cancel }
  }

  /** Read the bounded task list and remember cancellable ids.
   * @param signal Caller lifetime.
   * @returns Reported ids and states.
   */
  async tasks(signal: AbortSignal): Promise<{ id: string; status: string }[]> {
    if (!this.taskSupport.taskList) throw new Error('unsupported')
    const lifetime = AbortSignal.any([this.signal, signal])
    const tasks: { id: string; status: string }[] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    do {
      const page = await this.client.request({ method: 'tasks/list', params: cursor ? { cursor } : {} }, specTypeSchemas.ListTasksResult, { signal: lifetime })
      for (const item of page.tasks) tasks.push({ id: item.taskId, status: item.status })
      bounded(JSON.stringify(tasks))
      cursor = page.nextCursor
      if (cursor && (seen.has(cursor) || seen.size >= 64)) throw new Error('invalid-pagination')
      if (cursor) seen.add(cursor)
    } while (cursor)
    lifetime.throwIfAborted()
    this.taskIds = new Set(tasks.filter(task => task.status === 'working' || task.status === 'input_required').map(task => task.id))
    return tasks
  }

  /** Cancel a listed active task when the server permits it.
   * @param id Id from the current task list.
   * @param signal Caller lifetime.
   */
  async cancelTask(id: string, signal: AbortSignal): Promise<void> {
    if (!this.taskIds.has(id)) throw new Error('unknown-task')
    if (!this.taskSupport.taskCancel) throw new Error('unsupported')
    this.taskIds.delete(id)
    await this.client.request({ method: 'tasks/cancel', params: { taskId: id } }, specTypeSchemas.CancelTaskResult, { signal: AbortSignal.any([this.signal, signal]) })
  }

  /** URI and delivered update count for the active subscription. */
  get subscriptionView() { return this.watch && { uri: this.watch.uri, updates: this.watch.updates } }

  constructor(private readonly endpoint: string, readonly signal: AbortSignal) {
    this.client = new Client({ name: 'dsh-mcp-connections', version: '1' }, {
      versionNegotiation: { mode: 'auto' }, enforceStrictCapabilities: true,
      capabilities: { roots: { listChanged: true }, elicitation: { form: {} } }, inputRequired: { maxRounds: 4 },
      listChanged: { prompts: { debounceMs: 0, autoRefresh: false, onChanged: () => {
        this.revision++
        this.previewValue = undefined
      } } },
    })
    this.input = new OperatorInput(this.client, signal)
    this.client.setNotificationHandler('notifications/resources/updated', notification => {
      if (!signal.aborted && this.watch?.uri === notification.params.uri) this.watch.updates++
    })
  }

  /** Set the workspace root returned to this server.
   * @param path Absolute path resolved by the Host, or null to clear it.
   */
  setRoot(path: string | null): Promise<void> { return this.input.setRoot(path) }
  /** Resolve the currently pending form.
   * @param id Question id displayed to the user.
   * @param action Explicit operator decision.
   * @param values Entered fields for an accepted form.
   */
  answer(id: string, action: 'accept' | 'decline' | 'cancel', values: Record<string, string>): void { this.input.answer(id, action, values) }

  /** List resources when the server advertises subscriptions.
   * @param signal Caller lifetime.
   * @returns The resource URIs offered for selection.
   */
  async resources(signal: AbortSignal): Promise<string[]> {
    if (!this.client.getServerCapabilities()?.resources?.subscribe) throw new Error('unsupported')
    const lifetime = AbortSignal.any([signal, this.signal])
    const rows = (await this.client.listResources(undefined, { signal: lifetime, cacheMode: 'bypass' })).resources.map(resource => resource.uri)
    lifetime.throwIfAborted()
    bounded(JSON.stringify(rows))
    return rows
  }

  /** Change the one user-selected resource subscription.
   * @param uri URI listed by the connected server.
   * @param enabled Subscribe when true, otherwise unsubscribe.
   * @param signal Caller lifetime.
   */
  async subscription(uri: string, enabled: boolean, signal: AbortSignal): Promise<void> {
    if (this.changingWatch) throw new Error('connection-busy')
    this.changingWatch = true
    try {
      const current = this.watch
      const lifetime = AbortSignal.any([signal, this.signal])
      if (!enabled) {
        if (!current || current.uri !== uri) throw new Error('unknown-resource')
        if (current.stream) await current.stream.close()
        else await this.client.unsubscribeResource({ uri }, { signal: lifetime })
        this.watch = undefined
        return
      }
      if (current) throw new Error('connection-busy')
      if (!(await this.resources(lifetime)).includes(uri)) throw new Error('unknown-resource')
      if (this.client.getProtocolEra() === 'modern') {
        const stream = await this.client.listen({ resourceSubscriptions: [uri] }, { signal: lifetime })
        if (!stream.honoredFilter.resourceSubscriptions?.includes(uri)) { await stream.close(); throw new Error('unsupported') }
        this.watch = { uri, updates: 0, stream }
        void stream.closed.then(() => { if (this.watch?.stream === stream) this.watch = undefined })
      } else {
        await this.client.subscribeResource({ uri }, { signal: lifetime })
        this.watch = { uri, updates: 0 }
      }
    } finally { this.changingWatch = false }
  }

  /** Read templates and their arguments from the current catalog.
   * @param signal Caller lifetime.
   * @returns The bounded list for the operator.
   */
  async prompts(signal: AbortSignal): Promise<McpPrompt[]> {
    const lifetime = AbortSignal.any([signal, this.signal])
    const { prompts } = await this.client.listPrompts(undefined, { signal: lifetime, cacheMode: 'bypass' })
    lifetime.throwIfAborted()
    const catalog = prompts.map(({ name, description, arguments: args }) => ({ name, ...(description && { description }),
      arguments: (args ?? []).map(({ name, required, description }) => ({ name, required: required === true, ...(description && { description }) })) }))
    bounded(JSON.stringify(catalog))
    return catalog
  }

  /** Fetch the selected template and retain its text for confirmation.
   * @param name Current catalog name.
   * @param args Arguments entered by the operator.
   * @param signal Caller lifetime.
   * @returns Text to review and a single-use id.
   */
  async preview(name: string, args: Record<string, string>, signal: AbortSignal): Promise<McpPreview> {
    const revision = this.revision
    const available = await this.prompts(signal)
    const item = available.find(row => row.name === name)
    if (!item || item.arguments.some(arg => arg.required && (!Object.hasOwn(args, arg.name) || !args[arg.name]?.trim()))
      || Object.keys(args).some(key => !item.arguments.some(arg => arg.name === key))) throw new Error('invalid-arguments')
    bounded(JSON.stringify(args), 16_384)
    const lifetime = AbortSignal.any([signal, this.signal])
    const result = await this.client.getPrompt({ name, arguments: args }, { signal: lifetime })
    lifetime.throwIfAborted()
    if (revision !== this.revision) throw new Error('stale-preview')
    const messages = result.messages.map(message => {
      if (message.content.type !== 'text') throw new Error('text-only-preview')
      return '[' + message.role + ']\n' + message.content.text
    })
    const text = bounded('MCP template (untrusted remote content) ' + JSON.stringify({ endpoint: this.endpoint, name }) + '\n\n' + messages.join('\n\n'))
    this.previewValue = { id: randomUUID(), text }
    return { ...this.previewValue }
  }

  /** Consume the latest preview after the operator confirms.
   * @param id Id accompanying the reviewed text.
   * @returns The text for a single ordinary Session message.
   */
  takePreview(id: string): string {
    const pending = this.previewValue
    if (!pending || pending.id !== id) throw new Error('stale-preview')
    this.previewValue = undefined
    return pending.text
  }
}
