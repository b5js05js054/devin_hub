/** Read-only browser configuration projected by Client Modules from the Host schema. */
import type { Volatile, VolatileSnapshot } from '@deepseek-ai/cordis'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Explicitly public, JSON-compatible values of a package's top-level volatile fields. */
export type SyncedConfigValues = { readonly [field: string]: JsonValue }

/** A read-only reference whose snapshot is stable until its value changes. Updates commit every field before notifying. */
export interface SyncedConfigRef<T> extends Volatile<T>, ObservableSnapshot<VolatileSnapshot<T>> {}

/** Top-level volatile fields of the shared Host Config; absent, secret or unsupported values read undefined. */
export type SyncedConfig<C> = {
  readonly [K in keyof C as NonNullable<C[K]> extends Volatile<unknown> ? K : never]-?:
  NonNullable<C[K]> extends Volatile<infer V> ? SyncedConfigRef<V | undefined> : never
}

/** Activation-scoped lookup; only Client Modules can publish or update these values. */
export interface SyncedConfigService {
  /**
   * Read another package's current activation without capturing a global selection.
   * @param packageName - Exact graph package id.
   * @returns Its activation Config, or undefined while no activation exists.
   */
  resolveConfigByPackage<C>(packageName: string): SyncedConfig<C> | undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Read-only configuration of currently running Client plugin activations. */
    config: SyncedConfigService
  }
}
