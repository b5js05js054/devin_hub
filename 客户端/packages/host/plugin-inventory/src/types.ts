import type { Branded } from '@deepseek-ai/dsh-brand'
import type { PluginLocalizedMeta } from '@deepseek-ai/dsh-package-manifest'

/** Stable Loader-tree identity of one configured plugin entry. */
export type PluginEntryId = Branded<'PluginEntryId'>

/** Lifecycle state of an entry's root Fiber, or null when it has no live root Fiber. */
export type PluginFiberPhase =
  | 'pending'
  | 'loading'
  | 'active'
  | 'failed'
  | 'unloading'
  | null

/** One non-group Loader entry exposed to trusted clients. */
export interface PluginInventoryEntry {
  readonly entryId: PluginEntryId
  /** Exact module specifier imported by the Loader entry. */
  readonly moduleName: string
  /** Local package display metadata, independent of whether the entry is enabled. */
  readonly meta?: PluginLocalizedMeta
  /** Effective Loader enablement, including disabled ancestor groups. */
  readonly enabled: boolean
  readonly fiberPhase: PluginFiberPhase
}

/** Effective enablement of one preset composition row. */
export type PresetPluginEnablement = boolean | 'conditional'

/** One plugin row an agent preset's composition names. */
export interface AgentPresetPluginRow {
  /** Composition row id, or null when the row declares none. */
  readonly entryId: string | null
  /** Module specifier the row names. */
  readonly moduleName: string
  /** Local package display metadata, independent of whether the preset is mounted. */
  readonly meta?: PluginLocalizedMeta
  /**
   * Effective enablement, including disabled ancestor groups. `'conditional'`
   * marks a `!!js` disabled expression on a composition no session has
   * mounted, which only a Loader context can decide.
   */
  readonly enabled: PresetPluginEnablement
  /** The row's own `!!js` disabled expression, when it carries one. */
  readonly condition?: string
  /** Root-fiber phase when the composition is live; null otherwise. */
  readonly fiberPhase: PluginFiberPhase
}

/** One agent preset's identity and flattened composition in the inventory. */
export interface AgentPresetPluginGroup {
  /** Stable preset id. */
  readonly id: string
  /** Display name the preset published; a reader falls back to the id. */
  readonly name?: string
  /** Whether a session naming no preset composes this one. */
  readonly isDefault: boolean
  /** Why this preset's composition cannot be read; absent when rows answer. */
  readonly broken?: string
  /** Plugin rows in composition order; empty when the preset is broken. */
  readonly rows: readonly AgentPresetPluginRow[]
}

/** Where the Host obtained the displayed provider and model. */
export type ModelStatusSource = 'deployment' | 'selection' | 'request' | 'projection' | 'live'

/** Selected route and its availability in the current provider catalog. */
export interface ConfigurationModelStatus {
  readonly source: ModelStatusSource
  readonly provider: string
  readonly model: string
  readonly effort?: string
  readonly effortSource?: ModelStatusSource | 'adapter'
  readonly availability: 'available' | 'catalog-unavailable' | 'provider-failed' | 'provider-unlisted' | 'model-unlisted'
  /** An explicit effort is missing from the advertised levels for this exact route. */
  readonly effortUnlisted?: true
}

/** Tool names reported by the global or live Agent registry at read time. */
export interface ConfigurationToolsStatus {
  readonly source: 'global' | 'session'
  readonly names: readonly string[]
  /** Global names absent from the selected live Agent's visible registry. */
  readonly hidden: readonly string[]
}

/** Allowlisted Loader and preset state. No configuration, expressions or diagnostics cross this method. */
export interface ConfigurationPluginRow {
  readonly moduleName: string | null
  readonly entryId: string | null
  readonly enabled: PresetPluginEnablement
  readonly fiberPhase: PluginFiberPhase
}

/** Global entries and the configured rows for the selected or default preset. */
export interface ConfigurationPluginsStatus {
  readonly global: readonly ConfigurationPluginRow[]
  /** The roster is present, but the Session did not supply an observable preset selection. */
  readonly presetUnavailable?: true
  readonly preset?: {
    readonly id: string | null
    readonly source: 'session' | 'default'
    readonly state: 'configured' | 'broken' | 'missing'
    /** Active module names from the exact revision joined by the live Agent. */
    readonly activeModules?: readonly string[]
    /** Current configuration in the roster for this identity. */
    readonly rows: readonly ConfigurationPluginRow[]
  }
}

/** One read of deployment or Session configuration. A missing section names the unavailable source. */
export interface EffectiveConfigurationStatus {
  readonly model: ConfigurationModelStatus | null
  readonly modelUnavailable?: 'selection-unavailable' | 'catalog-unavailable'
  readonly tools: ConfigurationToolsStatus | null
  readonly toolsUnavailable?: 'session-inactive' | 'registry-unavailable'
  readonly plugins: ConfigurationPluginsStatus | null
}

/** Point-in-time inventory returned by the plugin inventory Remote. */
export interface PluginInventorySnapshot {
  /** Whether this Host exposes persistent current-profile management. */
  readonly managementAvailable?: boolean
  readonly entries: readonly PluginInventoryEntry[]
  /**
   * Per-preset compositions, present only when an agent-preset roster is
   * composed in this deployment.
   */
  readonly agentPresets?: readonly AgentPresetPluginGroup[]
}
