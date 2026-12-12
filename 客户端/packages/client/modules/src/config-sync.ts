/** Host publication of public volatile values, separated from safe defaults for unattributed and non-owner clients. */
import { isDeepStrictEqual } from 'node:util'
import { FiberState, resolveConfig, type Context, type Fiber } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { SyncedConfigValues } from '@deepseek-ai/dsh-client-config/types'
import type { WebBootEntry } from './client/manifest.ts'
import { syncedValues } from './config-projection.ts'

/** Configuration publication owned by one ClientModuleRegistry activation. */
export class SyncedConfigPublisher {
  private readonly values = new Map<string, SyncedConfigValues | undefined>()
  private readonly defaults = new Map<string, SyncedConfigValues | undefined>()
  private rows: ReadonlyMap<string, { readonly loaderName: string }> = new Map()
  private readonly watches = new Map<Fiber, () => void>()

  /**
   * @param ctx - Registry context; all watches leave with its activation.
   * @param changed - Recompose and notify after an effective value changes.
   */
  constructor(private readonly ctx: Context, private readonly changed: () => void) {
    ctx.on('internal/status', (fiber) => {
      if (fiber.entry === undefined || fiber.parent.fiber.entry === fiber.entry) return
      this.watch(fiber)
      this.refreshChanged(fiber.entry.options.name)
    })
    ctx.effect(() => () => {
      for (const dispose of this.watches.values()) dispose()
      this.watches.clear()
    }, 'client-modules: configuration watches')
  }

  /**
   * Project every composed package from its exact Loader source.
   * @param entries - Code descriptors whose config is replaced.
   * @param rows - Owning Loader name per package.
   * @returns Entries with only safe schema defaults.
   */
  apply(entries: WebBootEntry[], rows: ReadonlyMap<string, { readonly loaderName: string }>): WebBootEntry[] {
    this.rows = rows
    for (const id of this.values.keys()) if (!rows.has(id)) this.values.delete(id)
    for (const id of this.defaults.keys()) if (!rows.has(id)) this.defaults.delete(id)
    for (const [id, row] of rows) this.refresh(id, row.loaderName)
    return this.attach(entries, this.defaults)
  }

  /**
   * Attach effective values only after the registry has authenticated an owner principal.
   * @param entries - Public code descriptors.
   * @returns Descriptors containing the owner's allowlisted values.
   */
  ownerEntries(entries: WebBootEntry[]): WebBootEntry[] {
    return this.attach(entries, this.values)
  }

  private attach(entries: WebBootEntry[], values: ReadonlyMap<string, SyncedConfigValues | undefined>): WebBootEntry[] {
    return entries.map(({ config: _previous, ...row }) => {
      const config = values.get(row.id)
      return config === undefined ? row : { ...row, config }
    })
  }

  private watch(fiber: Fiber): void {
    if (fiber.state !== FiberState.ACTIVE || this.watches.has(fiber)) return
    const dispose = fiber.ctx.on('loader/volatile-update', () => {
      if (fiber.entry !== undefined) this.refreshChanged(fiber.entry.options.name)
    }, { prepend: true })
    this.watches.set(fiber, dispose)
    fiber.ctx.effect(() => () => { this.watches.delete(fiber); dispose() }, 'client-modules: volatile publication')
  }

  private refreshChanged(name: string): void {
    let changed = false
    for (const [id, row] of this.rows) if (row.loaderName === name && this.refresh(id, name)) changed = true
    if (changed) this.changed()
  }

  private refresh(id: string, loaderName: string): boolean {
    const fiber = [...this.ctx.loader.entries()].find(entry => entry.options.name === loaderName && entry.fiber?.uid !== null)?.fiber
    if (fiber === undefined) return false
    this.watch(fiber)
    const runtime = fiber.runtime
    const schema = runtime?.Config
    let values: SyncedConfigValues | undefined
    let defaults: SyncedConfigValues | undefined
    if (schema instanceof Schema) {
      const node = schema
      try { defaults = syncedValues(node, resolveConfig(runtime!, {}), id) } catch (error) {
        // Required Host fields may have no default; those clients receive no configuration.
        this.ctx.logger.debug(error)
      }
      if (fiber.state === FiberState.ACTIVE) {
        try { values = syncedValues(node, fiber.config, id) } catch (error) {
          // A bad projection is withdrawn rather than continuing to publish values under a changed schema.
          this.ctx.logger.error(error)
        }
      }
    }
    const changed = !isDeepStrictEqual(this.values.get(id), values) || !isDeepStrictEqual(this.defaults.get(id), defaults)
    this.values.set(id, values)
    this.defaults.set(id, defaults)
    return changed
  }
}
