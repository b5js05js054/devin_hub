/** Real Files resolution with only the provider HTTP endpoint replaced. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { AttachmentId, ImageVariantId } from '@deepseek-ai/dsh-attachment'
import type { RequestImageAttachment } from '@deepseek-ai/dsh-attachment'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { DeepSeekFileStore } from '../src/file-store.ts'
import { DeepSeekUploadIndex } from '../src/upload-index.ts'
import { RequestFiles } from '../src/request-files.ts'
import { prepareFileIds } from '../src/images.ts'
import { resolveAdapterOptions } from '../src/config.ts'
import { resolveRequestImageTarget } from '../src/request-pricing.ts'

function image(char: string): RequestImageAttachment {
  const attachment = { attachmentId: AttachmentId(`sha256:${char.repeat(64)}`), mediaType: 'image/png' as const, bytes: 3, width: 1, height: 1 }
  return { attachment, variantId: ImageVariantId(`sha256:${char.repeat(64)}`), data: Uint8Array.of(1, 2, 3), bytes: 3, mediaType: 'image/png', width: 1, height: 1, depth: 'uchar', space: 'srgb', hasAlpha: false }
}

describe('Files upload policy', () => {
  it('keeps the DeepSeek soft encoding target separate from its hard per-image limit', () => {
    expect(resolveRequestImageTarget({ id: 'vision' }, { width: 800, height: 400 })).toMatchObject({
      maxBytes: 2 * 1024 * 1024, imageTargetBytes: 2 * 1024 * 1024, maxImageBytes: 32 * 1024 * 1024,
    })
  })

  it('resolves distinct images concurrently up to the configured per-request limit', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-upload-policy-'))
    onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })
    let active = 0
    let peak = 0
    let sequence = 0
    const waiting: { resolve: (response: Response) => void; response: Response }[] = []
    const store = new DeepSeekFileStore({ index: new DeepSeekUploadIndex(join(root, 'index.json')),
      fetch: async () => {
        active++
        peak = Math.max(peak, active)
        const id = `file-${++sequence}`
        const result = Promise.withResolvers<Response>()
        waiting.push({ resolve: result.resolve, response: Response.json({ id, type: 'file', size_bytes: 3, created_at: new Date().toISOString(), filename: 'dsh-image.png', mime_type: 'image/png' }) })
        if (waiting.length === 2) {
          for (const entry of waiting.splice(0)) entry.resolve(entry.response)
        }
        return result.promise.finally(() => { active-- })
      },
    })
    const connection = resolveAdapterOptions({ fileUploadConcurrency: 2, filesApiTimeoutMs: 10_000 })
    const files = new RequestFiles(store, { baseURL: 'https://files.example', headers: {} }, connection.filePolicy, connection.filesApiTimeoutMs, new AbortController().signal, () => {})
    const images = ['a', 'b', 'c', 'd'].map(image)
    const messages = [createUserMessage({ source: { kind: 'user' }, content: images.map(version => ({ type: 'image', attachment: version.attachment })) })]
    const ids = await prepareFileIds(messages, new Map(images.map(version => [version.attachment.attachmentId, version])), files)
    expect(ids.size).toBe(4)
    expect(peak).toBe(2)
  })
})
