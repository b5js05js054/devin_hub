/** One browser-owned observation of the optional connector catalog and custom server dictionary. */
import type { Context } from '@deepseek-ai/cordis'
import type { BundleInfo } from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-mcp-manager/remote'
import type {} from '@deepseek-ai/dsh-experimental-client-ui-connectors/remote'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { CustomServersList, ServerDraft } from '../types.ts'

/** Stable immutable snapshots consumed through the renderer's injected hook. */
export interface ConnectorsState {
  readonly bundles: readonly BundleInfo[]
  readonly servers: CustomServersList
  readonly busy: boolean
  readonly failed: boolean
  readonly probe: string | undefined
}
/** Injected observations and commands; components receive no Context or service objects. */
export interface ConnectorsFace {
  readonly hooks: { readonly connectors: ConnectorsController['state'] }
  readonly switch: (name: string, enabled: boolean) => Promise<boolean>
  readonly save: (draft: ServerDraft, revision: string, id?: string) => Promise<boolean>
  readonly remove: (id: string, revision: string) => Promise<boolean>
  readonly restart: (name: string) => Promise<boolean>
  readonly probe: (name: string) => Promise<boolean>
  readonly enableServer: (name: string, enabled: boolean, revision: string) => Promise<boolean>
}

/** Owns the Host stream through disposal and suppresses late browser updates. */
export class ConnectorsController {
  readonly state = createSnapshotStore<ConnectorsState>({
    bundles: [], servers: { available: false }, busy: false, failed: false, probe: undefined,
  })
  private disposed = false
  private read = 0
  private readonly stream
  private readonly observing: Promise<void>
  constructor(private readonly ctx: Context) {
    this.stream = ctx.remote.$stream<CustomServersList>({
      name: 'Custom MCP servers',
      open: signal => ctx.remote.connectors.watchServers(signal),
      ended: () => new Error('Custom MCP server stream ended'),
      carrierFailed: () => { this.patch({ failed: true }) },
    })
    this.observing = this.observe()
    void this.load()
  }
  /** @returns callbacks that delegate only explicit gestures to the Host. */
  face(): ConnectorsFace {
    return { hooks: { connectors: this.state }, switch: (name, enabled) => this.run(async () => {
      const result = await this.ctx.remote.pluginManager.setBundleEnabled(name, enabled)
      return result.ok && result.value.application === 'applied'
    }), save: (draft, revision, id) => this.run(async () => (await this.ctx.remote.connectors.saveServer(draft, revision, id)).ok),
    remove: (id, revision) => this.run(async () => (await this.ctx.remote.connectors.removeServer(id, revision)).ok),
    enableServer: (id, enabled, revision) => this.run(async () =>
      (await this.ctx.remote.connectors.setServerEnabled(id, enabled, revision)).ok),
    restart: name => this.run(async () => (await this.ctx.remote.mcpManager.restart(name)).ok),
    probe: name => this.run(async () => {
      const answer = await this.ctx.remote.mcpManager.probe(name, new AbortController().signal)
      if (!answer.ok) return false
      this.patch({ probe: JSON.stringify(answer.value) })
      return answer.value.ok
    }),
    }
  }
  /** Read installation facts; latest request alone publishes. @returns after the latest response settles. */
  async load(): Promise<void> {
    const read = ++this.read
    try {
      const answer = await this.ctx.remote.pluginManager.listBundles()
      if (this.disposed || read !== this.read) return
      if (answer.ok) this.patch({ bundles: answer.value })
      else this.patch({ failed: true })
    } catch (error) { if (!this.disposed) { this.ctx.logger.warn(error); this.patch({ failed: true }) } }
  }
  /** Stop the stream before its Remote contribution leaves. @returns after all observation settles. */
  async dispose(): Promise<void> { this.disposed = true; await this.stream.dispose(); await this.observing }
  private async observe(): Promise<void> {
    try { for await (const item of this.stream) { if (this.disposed) return; this.patch({ servers: item.value }); item.accept() } }
    catch (error) { if (!this.disposed) { this.ctx.logger.warn(error); this.patch({ failed: true }) } }
  }
  private async run(action: () => Promise<boolean>): Promise<boolean> {
    if (this.isDisposed() || this.state.getSnapshot().busy) return false
    this.patch({ busy: true, failed: false })
    try { const ok = await action(); if (!this.isDisposed()) { this.patch({ failed: !ok }); await this.load() } return ok }
    catch (error) { if (!this.isDisposed()) { this.ctx.logger.warn(error); this.patch({ failed: true }) } return false }
    finally { if (!this.isDisposed()) this.patch({ busy: false }) }
  }
  private isDisposed(): boolean { return this.disposed }
  private patch(value: Partial<ConnectorsState>): void { if (!this.disposed) this.state.set({ ...this.state.getSnapshot(), ...value }) }
}
