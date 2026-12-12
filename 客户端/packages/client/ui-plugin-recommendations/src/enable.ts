/** Exact-target recommendation activation from the current Host catalog. */
import type { BundleInfo, ChangeResult, InstallBundleOptions } from '@deepseek-ai/dsh-plugin-manager/types'

/** Plugin-manager operations available to the admitted recommendation executor. */
export interface RecommendationManager {
  /** @returns bundles currently offered by the Host. */
  listBundles(): Promise<BundleInfo[]>
  /** @param spec - Host-issued exact target. @param options - explicit installation settings. @returns persisted change. */
  installBundle(spec: string, options?: InstallBundleOptions): Promise<ChangeResult>
  /** @param name - offered bundle. @param enabled - desired activation. @returns persisted change. */
  setBundleEnabled(name: string, enabled: boolean): Promise<ChangeResult>
}

/** Outcome recorded on the action card, not an optimistic installed flag. */
export interface RecommendationResult {
  readonly phase: 'enabled' | 'failed'
  readonly data: { readonly reason?: string; readonly application?: ChangeResult['application'] }
}

/**
 * Activate a listed official bundle, installing only its Host-issued target when files are absent.
 * @param name - proposed catalog bundle name; never an installation spec.
 * @param signal - caller cancellation before a profile mutation begins.
 * @param manager - current profile manager.
 * @returns the persisted application outcome; a failed activation is not reported as enabled.
 */
export async function enableRecommendation(
  name: string, signal: AbortSignal | undefined, manager: RecommendationManager,
): Promise<RecommendationResult> {
  signal?.throwIfAborted()
  const bundle = (await manager.listBundles()).find(bundle => bundle.name === name && bundle.official)
  signal?.throwIfAborted()
  if (bundle === undefined || bundle.readOnlyReason !== undefined || bundle.error !== undefined) {
    return { phase: 'failed', data: { reason: 'unavailable' } }
  }
  if (bundle.enabled && bundle.availability !== 'missing') {
    return { phase: 'enabled', data: { application: 'applied' } }
  }
  let receipt: ChangeResult
  try {
    if (bundle.availability === 'missing') {
      if (bundle.installed || bundle.installTarget === undefined) return { phase: 'failed', data: { reason: 'unavailable' } }
      receipt = await manager.installBundle(bundle.installTarget.spec, { enabled: true, saveExact: true })
    } else receipt = await manager.setBundleEnabled(bundle.name, true)
  } catch (_unconfirmedMutation) {
    return { phase: 'failed', data: { reason: 'unconfirmed' } }
  }
  if (receipt.application === 'applied' || receipt.application === 'restart-required') {
    return { phase: 'enabled', data: { application: receipt.application } }
  }
  return { phase: 'failed', data: { reason: receipt.error?.code ?? receipt.application, application: receipt.application } }
}

