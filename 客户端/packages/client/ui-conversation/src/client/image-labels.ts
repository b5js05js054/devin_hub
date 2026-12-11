/** Attachment error and limit copy owned by the conversation input flow. */

import type { ImageAttachmentLimits } from '@deepseek-ai/dsh-attachment'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConversationKey } from './locales.ts'

/**
 * Check projected image count and encoded byte limits for an entire intake batch.
 * @param t - conversation locale.
 * @param limits - live Host limits, when published.
 * @param existing - sizes of images already in the draft.
 * @param files - candidate files; only Host-listed image types count.
 * @returns localized failure, or null when intake can continue.
 */
export function imageBatchLimitError(
  t: Translate<ConversationKey>, limits: ImageAttachmentLimits | undefined,
  existing: readonly number[], files: readonly File[],
): string | null {
  if (limits === undefined) return null
  const mediaTypes: readonly string[] = limits.mediaTypes
  const incoming = files.filter(file => mediaTypes.includes(file.type))
  if (existing.length + incoming.length > limits.maxImagesPerMessage) return attachmentErrorText(t, 'TOO_MANY_IMAGES', limits)
  if (incoming.some(file => file.size > limits.maxImageBytes)) return attachmentErrorText(t, 'IMAGE_TOO_LARGE', limits)
  const bytes = existing.reduce((sum, size) => sum + size, 0) + incoming.reduce((sum, file) => sum + file.size, 0)
  return bytes > limits.maxMessageImageBytes ? attachmentErrorText(t, 'IMAGES_TOO_LARGE', limits) : null
}

/**
 * Check the displayed raster's intrinsic dimensions against the current Host limits.
 * @param t - conversation locale.
 * @param limits - live Host limits.
 * @param width - decoded image width.
 * @param height - decoded image height.
 * @returns localized failure, or null within the image limits.
 */
export function previewImageDimensionError(
  t: Translate<ConversationKey>, limits: ImageAttachmentLimits, width: number, height: number,
): string | null {
  if (width * height > limits.maxImagePixels) return attachmentErrorText(t, 'IMAGE_TOO_MANY_PIXELS', limits)
  if (Math.max(width, height) > limits.maxImageDimension) return attachmentErrorText(t, 'IMAGE_DIMENSION_TOO_LARGE', limits)
  return null
}

/**
 * Byte count as user-facing megabytes (`10MB`, `2.5MB`).
 * @param bytes - the byte count.
 * @returns the rounded megabyte text.
 */
export function imageSizeText(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  return `${Number.isInteger(mb) ? String(mb) : mb.toFixed(1)}MB`
}

/**
 * Product copy for a host attachment rejection (the `details.reason` of
 * `session/attachment-invalid` or `subagent/attachment-invalid`).
 * User-solvable reasons name the limit and the way out;
 * reasons the user cannot act on fold into one send-failed line carrying the
 * reason code for a bug report.
 * @param t - the conversation-namespace translate.
 * @param reason - the wire `details.reason` code.
 * @param limits - projected limits interpolated into count/size copy, when known.
 * @returns the banner text.
 */
export function attachmentErrorText(
  t: Translate<ConversationKey>,
  reason: string,
  limits?: ImageAttachmentLimits,
): string {
  switch (reason) {
    case 'MODEL_DOES_NOT_SUPPORT_IMAGES': return t('image.modelUnsupported')
    // A prompt cited a file the Host has no staged upload for (expired
    // process, foreign id): solvable by re-adding the file.
    case 'FILE_NOT_STAGED': return t('file.notStaged')
    case 'IMAGE_TOO_MANY_PIXELS': return t('image.tooManyPixels')
    case 'IMAGE_DIMENSION_TOO_LARGE':
      if (limits !== undefined) return t('image.dimensionTooLarge', { size: limits.maxImageDimension })
      break
    // Undecodable bytes or a declared type its bytes contradict: solvable by
    // replacing or re-exporting the file, so it reads as a format problem.
    case 'INVALID_IMAGE':
    case 'IMAGE_TYPE_MISMATCH':
      return t('image.unsupportedType')
    case 'TOO_MANY_IMAGES':
      if (limits !== undefined) return t('image.tooMany', { count: limits.maxImagesPerMessage })
      break
    case 'IMAGE_TOO_LARGE':
      if (limits !== undefined) return t('image.fileTooLarge', { size: imageSizeText(limits.maxImageBytes) })
      break
    case 'IMAGES_TOO_LARGE':
      if (limits !== undefined) return t('image.totalTooLarge', { size: imageSizeText(limits.maxMessageImageBytes) })
      break
    default: break
  }
  return t('image.sendFailed', { reason })
}
