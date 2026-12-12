/** Per-model image encoding limits exercised at the public adapter and history conversion. */
import { Context } from '@deepseek-ai/cordis'
import AttachmentStore, { AttachmentId, ImageVariantId } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentLimits, ImageAttachmentRef, RequestImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { PiAiAdapter } from '../src/adapter.ts'
import { resolveProfiles } from '../src/config.ts'
import { toPiContext } from '../src/context.ts'
import { memoryAuth } from './auth-double.ts'

const ref: ImageAttachmentRef = { attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`), mediaType: 'image/png', bytes: 3, width: 1600, height: 800 }
class Images extends AttachmentStore {
  override readonly imageLimits: ImageAttachmentLimits = { maxImageBytes: 3, maxImagePixels: 1600 * 800, maxImageDimension: 1600, maxImagesPerMessage: 5, maxMessageImageBytes: 15, mediaTypes: ['image/png'] }
  override validateImage(): Promise<void> { throw new Error('unexpected image admission') }
  override saveImage(): Promise<ImageAttachmentRef> { throw new Error('unexpected image write') }
  override readImage(): Promise<StoredImageAttachment> { throw new Error('unexpected canonical image read') }
  override readImageRequest(attachment: ImageAttachmentRef): Promise<RequestImageAttachment> {
    return Promise.resolve({ attachment, variantId: ImageVariantId(`sha256:${'b'.repeat(64)}`), data: Uint8Array.of(1, 2, 3), bytes: 3, mediaType: 'image/png', width: 1, height: 1, depth: 'uchar', space: 'srgb', hasAlpha: false })
  }
}

describe('pi-ai model image policy', () => {
  it('allocates a stable raw byte share and applies configured model dimensions', () => {
    const profiles = resolveProfiles({ gateway: { api: 'openai-completions', baseURL: 'https://gateway.example/v1', models: [{ id: 'vision', input: ['text', 'image'] }],
      requestImageMaxDimension: 800, requestImageMaxBytes: 1000, requestImageBudgetCount: 2, maxRequestImageBytes: 800,
    } })
    const adapter = new PiAiAdapter({ profiles: () => profiles, resolveApiKey: async () => 'test-key', auth: memoryAuth() })
    expect(adapter.imageRequestTarget('gateway', 'vision', ref)).toMatchObject({ width: 800, height: 400, maxBytes: 300, maxImageBytes: 300, imageTargetBytes: 300 })
  })

  it('rejects a request budget too small to encode one image per fixed share', () => {
    expect(() => resolveProfiles({ gateway: { api: 'openai-completions', baseURL: 'https://gateway.example/v1', models: [{ id: 'vision' }],
      maxRequestImageBytes: 7, requestImageBudgetCount: 2,
    } })).toThrow(/four base64 bytes/)
  })

  it('refuses encoded bytes over the per-image hard allocation before serialization', async () => {
    const attachments = new Images(new Context())
    const messages = [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'image', attachment: ref }] })]
    await expect(toPiContext({ provider: 'gateway', model: 'vision', messages }, { attachments, resolveImageAccess: () => undefined,
      requestImagePolicy: { maxPixels: 1, maxBytes: 2 },
    })).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('image byte limit') as string })
  })

  it('requires a logged batch offload when retained occurrences exceed the count cap', async () => {
    const attachments = new Images(new Context())
    const messages = [createUserMessage({ source: { kind: 'user' }, content: Array.from({ length: 5 }, () => ({ type: 'image' as const, attachment: ref })) })]
    await expect(toPiContext({ provider: 'gateway', model: 'vision', messages }, { attachments, resolveImageAccess: () => undefined,
      maxRequestImageBytes: 1000, maxRequestImages: 4, imageOffloadCountQuantum: 2,
    })).rejects.toMatchObject({ failure: { code: 'IMAGE_OFFLOAD_REQUIRED', offloadImages: 2 } })
  })
})
