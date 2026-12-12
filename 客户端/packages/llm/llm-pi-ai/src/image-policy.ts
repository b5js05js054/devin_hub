/** Selected-model resize metadata and route-owned image allocations. */
import type { Api, Model } from '@earendil-works/pi-ai'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { DEFAULT_REQUEST_IMAGE_MAX_BYTES } from './config.ts'
import type { ResolvedPiAiProviderProfile } from './config.ts'
import type { PiImageRequestBudget } from './context.ts'

/** Resolve stable per-image bytes and dimensions for encoding and screenshot coordinates.
 * @param model - selected pi-ai model with optional catalog resize metadata.
 * @param profile - validated route image policy.
 * @returns raw byte allocation and optional per-axis limits; the allocation does not depend on history length.
 */
export function resolveImageRequestBudget(model: Pick<Model<Api>, 'inputLimits'>, profile: Pick<ResolvedPiAiProviderProfile,
  'requestImagePixelBudget' | 'requestImageMaxDimension' | 'requestImageMaxBytes' | 'maxRequestImageBytes' | 'requestImageBudgetCount'>): PiImageRequestBudget {
  const resize = model.inputLimits?.images?.resize
  const maxWidth = profile.requestImageMaxDimension ?? resize?.maxWidth
  const maxHeight = profile.requestImageMaxDimension ?? resize?.maxHeight
  const catalogBytes = resize?.maxBytes === undefined ? undefined : Math.floor(resize.maxBytes / 4) * 3
  const allocatedBytes = Math.floor(profile.maxRequestImageBytes / profile.requestImageBudgetCount / 4) * 3
  const maxBytes = Math.min(allocatedBytes, profile.requestImageMaxBytes ?? catalogBytes ?? DEFAULT_REQUEST_IMAGE_MAX_BYTES)
  if (maxBytes < 1) throw new LlmError('pi-ai image byte budget cannot encode a nonempty base64 image; increase the image byte limits.', 'INVALID_CONFIG')
  return { maxPixels: profile.requestImagePixelBudget, maxBytes,
    ...maxWidth === undefined ? {} : { maxWidth },
    ...maxHeight === undefined ? {} : { maxHeight },
  }
}
