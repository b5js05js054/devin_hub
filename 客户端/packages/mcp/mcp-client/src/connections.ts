/** Owner-operated MCP Host gateway. No MCP traffic occurs until the user connects. */
import { Service, type Context } from '@deepseek-ai/cordis'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type {} from '@deepseek-ai/dsh-credentials'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type {} from '@deepseek-ai/dsh-workspace'
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { ManagedConnection } from './managed.ts'
import type { McpConnectionInput, McpConnectionView, McpPreview, McpPrompt } from './types.ts'

const preferences = defineDomain({
  name: 'mcp_connection', version: 1,
  global: { schema: z.object({ endpoint: z.string().max(2048), clientId: z.string().max(256) }).strict(), initial: { endpoint: '', clientId: '' } },
  tables: {},
})

const safeErrors = new Set(['invalid-endpoint','invalid-client','connection-busy','stale-generation','invalid-arguments','stale-preview',
  'unknown-task','unknown-resource','unsupported','invalid-answer','stale-question','text-only-preview','content-too-large'])

/** Remote actions available to the host owner in MCP settings. */
export class McpConnections extends TypertRemoteService {
  static inject = ['credentials', 'workspaceRegistry', 'storageDomain']
  private owner!: ManagedConnection

  constructor(ctx: Context) {
    super(ctx, 'mcpConnections')
  }

  /** Restore the public connection settings before the Remote namespace becomes available. */
  protected async [Service.init](): Promise<void> {
    const store = await this.ctx.storageDomain.open(preferences)
    this.owner = new ManagedConnection(this.ctx.credentials, store.global.get(), input => store.global.set(input))
    this.ctx.effect(() => async () => {
      try { await this.owner.dispose() } finally { await store.close() }
    }, 'mcp-connections: close user connection and preferences')
  }

  private checkOwner() {
    if (principalOf(this.ctx.invocation)) throw new RemoteError('gateway/bad-request', 'owner-required', {})
  }

  private async run<T>(operation: () => Promise<T> | T): Promise<T> {
    this.checkOwner()
    try { return await operation() } catch (error) {
      const code = error instanceof Error && safeErrors.has(error.message) ? error.message : 'operation-failed'
      throw new RemoteError('gateway/bad-request', code, {})
    }
  }

  /** Read the current connection, subscription and pending question.
   * @returns Secret-free operator status.
   */
  @Remote('status')
  status(): McpConnectionView { this.checkOwner(); return this.owner.view() }

  /** Start one local HTTP connection.
   * @param input Endpoint and OAuth public client id.
   * @param signal Caller lifetime during initial negotiation.
   * @returns Status or browser consent URL.
   */
  @Remote('connect')
  connect(input: McpConnectionInput, signal: AbortSignal): Promise<McpConnectionView> { return this.run(() => this.owner.connect(input, signal)) }

  /** Disconnect the addressed generation and keep its stored grant.
   * @param generation Status generation rendered by the operator.
   */
  @Remote('disconnect')
  disconnect(generation: number): Promise<void> { return this.run(() => { this.current(generation); return this.owner.disconnect() }) }

  /** Disconnect and revoke the grant.
   * @param generation Status generation rendered by the operator.
   * @returns Whether the issuer confirmed both revocations.
   */
  @Remote('revoke')
  revoke(generation: number): Promise<boolean> { return this.run(() => { this.current(generation); return this.owner.revoke() }) }

  private current(generation: number) {
    if (this.owner.view().generation !== generation) throw new Error('stale-generation')
  }

  /** List current prompt templates.
   * @param generation Connected generation.
   * @param signal Caller lifetime.
   * @returns Templates and their expected string arguments.
   */
  @Remote('prompts')
  prompts(generation: number, signal: AbortSignal): Promise<McpPrompt[]> { return this.run(() => this.owner.prompts(generation, signal)) }

  /** Fetch a text-only preview without sending it to a Session.
   * @param generation Connected generation.
   * @param name Template name from the current list.
   * @param args Operator-supplied argument values.
   * @param signal Caller lifetime.
   * @returns Exact text and its single-use confirmation id.
   */
  @Remote('preview')
  preview(generation: number, name: string, args: Record<string, string>, signal: AbortSignal): Promise<McpPreview> {
    return this.run(() => this.owner.preview(generation, name, args, signal))
  }

  /** Consume one reviewed preview for an ordinary Session prompt.
   * @param generation Connected generation.
   * @param id Preview id explicitly confirmed by the operator.
   * @returns Text for the normal user-message submission.
   */
  @Remote('confirm')
  confirm(generation: number, id: string): Promise<string> { return this.run(() => this.owner.takePreview(generation, id)) }

  /** Resolve the user-selected root through the Host workspace registry.
   * @param generation Connected generation.
   * @param workspaceId Registered workspace, or null to revoke its root.
   */
  @Remote('root')
  root(generation: number, workspaceId: WorkspaceId | null): Promise<void> {
    return this.run(() => {
      const workspace = workspaceId === null ? undefined : this.ctx.workspaceRegistry.get(workspaceId)
      if (workspaceId !== null && !workspace) throw new Error('invalid-root')
      return this.owner.session(generation).setRoot(workspace?.path ?? null)
    })
  }

  /** Complete or dismiss the pending form.
   * @param generation Connected generation.
   * @param id Pending question id.
   * @param action Operator decision.
   * @param values Visible field values.
   */
  @Remote('answer')
  answer(generation: number, id: string, action: 'accept' | 'decline' | 'cancel', values: Record<string, string>): Promise<void> {
    return this.run(() => this.owner.session(generation).answer(id, action, values))
  }

  /** List subscribable resource URIs.
   * @param generation Connected generation.
   * @param signal Caller lifetime.
   * @returns Current URIs.
   */
  @Remote('resources')
  resources(generation: number, signal: AbortSignal): Promise<string[]> { return this.run(() => this.owner.session(generation).resources(signal)) }

  /** Change one explicit resource subscription.
   * @param generation Connected generation.
   * @param uri Resource from the current catalog.
   * @param enabled Subscribe or unsubscribe.
   * @param signal Caller lifetime during the request.
   */
  @Remote('subscribe')
  subscribe(generation: number, uri: string, enabled: boolean, signal: AbortSignal): Promise<void> {
    return this.run(() => this.owner.session(generation).subscription(uri, enabled, signal))
  }

  /** List the server's negotiated tasks.
   * @param generation Connected generation.
   * @param signal Caller lifetime.
   * @returns Displayable task ids and statuses.
   */
  @Remote('tasks')
  tasks(generation: number, signal: AbortSignal): Promise<{ id: string; status: string }[]> { return this.run(() => this.owner.session(generation).tasks(signal)) }

  /** Cancel a working task from this generation's list.
   * @param generation Connected generation.
   * @param id Current listed task id.
   * @param signal Caller lifetime.
   */
  @Remote('cancelTask')
  cancelTask(generation: number, id: string, signal: AbortSignal): Promise<void> { return this.run(() => this.owner.session(generation).cancelTask(id, signal)) }
}

export default McpConnections
