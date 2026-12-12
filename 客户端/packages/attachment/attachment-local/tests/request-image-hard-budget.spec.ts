/** Real codec regressions at the public attachment request-image seam. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import sharp from 'sharp'
import { expect, it, onTestFinished } from 'vitest'
import { isAttachmentError } from '@deepseek-ai/dsh-attachment'
import LocalAttachmentStore from '../src/index.ts'
import { requestImageVariantId } from '../src/request-image.ts'

async function noisyImage(width: number, height: number, channels: 3 | 4 = 3): Promise<Uint8Array> {
  const pixels = new Uint8Array(width * height * channels)
  let state = 0x2545f491
  for (let index = 0; index < pixels.length; index += 1) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    pixels[index] = state & 0xff
  }
  return new Uint8Array(await sharp(pixels, { raw: { width, height, channels } }).png().toBuffer())
}

async function store(): Promise<LocalAttachmentStore> {
  const dshHome = await mkdtemp(join(tmpdir(), 'dsh-image-hard-budget-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(dshHome, { recursive: true, force: true })
  })
  return new LocalAttachmentStore(ctx, { dshHome })
}

it('reduces the actual JPEG raster after all qualities exceed the hard byte limit without changing canonical bytes', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(128, 128), mediaType: 'image/png' })
  const canonical = await attachments.readImage(attachment)
  const target = { width: 128, height: 128, maxBytes: 1, maxImageBytes: 1000, imageTargetBytes: 1 }

  const request = await attachments.readImageRequest(attachment, target)

  expect(request.bytes).toBe(request.data.byteLength)
  expect(request.bytes).toBeLessThanOrEqual(1000)
  expect(request.width).toBeLessThan(128)
  expect(request.height).toBeLessThan(128)
  expect(request.mediaType).toBe('image/jpeg')
  await expect(sharp(request.data).metadata()).resolves.toMatchObject({ width: request.width, height: request.height, depth: 'uchar', space: 'srgb', hasAlpha: false })
  await expect(attachments.readImage(attachment)).resolves.toEqual(canonical)
})

it('rejects an impossible hard byte limit while the legacy soft target still returns a valid image', async () => {
  const attachments = await store()
  const source = new Uint8Array(await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).png().toBuffer())
  const attachment = await attachments.saveImage({ data: source, mediaType: 'image/png' })
  const legacy = await attachments.readImageRequest(attachment, { width: 1, height: 1, maxBytes: 1 })
  expect(legacy.bytes).toBeGreaterThan(1)
  const error: unknown = await attachments.readImageRequest(attachment, { width: 1, height: 1, maxImageBytes: 1 })
    .catch((cause: unknown) => cause)
  expect(error).toMatchObject({ name: 'AttachmentError', code: 'IMAGE_REQUEST_TOO_LARGE' })
  expect(isAttachmentError(error)).toBe(true)
  await expect(attachments.readImage(attachment)).resolves.toMatchObject({ data: source })
})

it('keeps full resolution for an unreachable soft target and preserves alpha while shrinking for a hard limit', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(96, 96, 4), mediaType: 'image/png' })
  const soft = await attachments.readImageRequest(attachment, { width: 96, height: 96, imageTargetBytes: 1 })
  expect(soft).toMatchObject({ width: 96, height: 96, mediaType: 'image/webp', hasAlpha: true })
  expect(soft.bytes).toBeGreaterThan(1)
  const hard = await attachments.readImageRequest(attachment, { width: 96, height: 96, maxImageBytes: 1000 })
  expect(hard.bytes).toBeLessThanOrEqual(1000)
  expect(hard.width).toBeLessThan(96)
  await expect(sharp(hard.data).metadata()).resolves.toMatchObject({ hasAlpha: true, format: 'webp' })
})

it('validates request resize controls before a store can serve image requests', () => {
  for (const requestImageMinShrinkFactor of [1, 0, Infinity, NaN]) {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    expect(() => new LocalAttachmentStore(ctx, { requestImageMinShrinkFactor }))
      .toThrow(/requestImageMinShrinkFactor/)
  }
  for (const requestImageByteHeadroom of [0, -1, 1.1, Infinity, NaN]) {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    expect(() => new LocalAttachmentStore(ctx, { requestImageByteHeadroom }))
      .toThrow(/requestImageByteHeadroom/)
  }
})

it('regenerates a dimension-compatible cached image that exceeds the hard byte limit', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(128, 128), mediaType: 'image/png' })
  const target = { width: 64, height: 64, maxImageBytes: 1000 }
  const initial = await attachments.readImageRequest(attachment, target)
  const root = join(attachments.root, '..', '..', 'cache', 'attachments', 'request-images')
  const hash = String(initial.variantId).slice(7)
  const path = join(root, hash.slice(0, 2), hash)
  const oversized = await noisyImage(64, 64)
  expect(oversized.byteLength).toBeGreaterThan(1000)
  await writeFile(path, oversized)

  const request = await attachments.readImageRequest(attachment, target)

  expect(request.bytes).toBeLessThanOrEqual(1000)
  expect(request.data).toEqual(initial.data)
  await expect(readFile(path)).resolves.toEqual(Buffer.from(initial.data))
})

it('keeps cache identity tied to effective budgets and resize controls', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(32, 16), mediaType: 'image/png' })
  const target = { width: 32, height: 16, maxImageBytes: 1000, imageTargetBytes: 500 }
  const id = requestImageVariantId(attachment, target)
  expect(requestImageVariantId(attachment, { ...target, maxImageBytes: 2000 })).not.toBe(id)
  expect(requestImageVariantId(attachment, { ...target, imageTargetBytes: 400 })).not.toBe(id)
  expect(requestImageVariantId(attachment, { ...target, maxHeight: 8 })).not.toBe(id)
  expect(requestImageVariantId(attachment, target, { minShrinkFactor: 2, byteHeadroom: 1 })).not.toBe(id)
  expect(requestImageVariantId(attachment, { ...target, maxBytes: 100 })).toBe(id)
  const modern = { width: 32, height: 16, maxImageBytes: 1000 }
  expect(requestImageVariantId(attachment, modern)).toBe(requestImageVariantId(attachment, { ...modern, imageTargetBytes: 1000 }))
})

it.each([
  { maxImageBytes: 0 }, { imageTargetBytes: 0 }, { maxWidth: 0, maxBytes: 1000 },
  { maxHeight: 1.5, maxBytes: 1000 }, { maxImageBytes: 500, imageTargetBytes: 501 }, {},
])('rejects invalid or missing byte and axis limits: %j', async (limits) => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(2, 1), mediaType: 'image/png' })
  await expect(attachments.readImageRequest(attachment, { width: 2, height: 1, ...limits }))
    .rejects.toMatchObject({ code: 'INVALID_ATTACHMENT_REF' })
})

it('accepts exact encoded-byte limits without further resolution loss', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(64, 32), mediaType: 'image/png' })
  const candidate = await attachments.readImageRequest(attachment, { width: 32, height: 16, maxBytes: 1 })
  const exact = await attachments.readImageRequest(attachment, {
    width: 32, height: 16, maxImageBytes: candidate.bytes, imageTargetBytes: 1,
  })
  expect(exact).toMatchObject({ width: 32, height: 16, bytes: candidate.bytes })
  expect(exact.data).toEqual(candidate.data)
})

it('isolates a cancelled waiter from a concurrent hard-budget read and resumes with identical cached bytes', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(256, 128), mediaType: 'image/png' })
  const target = { width: 128, height: 64, maxImageBytes: 1000 }
  const controller = new AbortController()
  const reason = new Error('cancel one image request')
  const cancelled = attachments.readImageRequest(attachment, target, controller.signal)
  const survivor = attachments.readImageRequest(attachment, target)
  const rejected = expect(cancelled).rejects.toBe(reason)
  controller.abort(reason)
  await rejected
  const completed = await survivor
  expect(completed.bytes).toBeLessThanOrEqual(1000)
  expect((await attachments.readImageRequest(attachment, target)).data).toEqual(completed.data)
})

it('checks the canonical reference again on a cached request instead of accepting substituted dimensions', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(64, 32), mediaType: 'image/png' })
  const target = { width: 32, height: 16, maxImageBytes: 1000 }
  await attachments.readImageRequest(attachment, target)
  await expect(attachments.readImageRequest({ ...attachment, width: 32, height: 16 }, target))
    .rejects.toMatchObject({ code: 'ATTACHMENT_CORRUPT' })
})

it('retains each caller reference when concurrent names and forged metadata share a transform identity', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(64, 32), mediaType: 'image/png', name: 'first.png' })
  const target = { width: 32, height: 16, maxImageBytes: 1000 }
  const genuine = attachments.readImageRequest(attachment, target)
  const renamed = attachments.readImageRequest({ ...attachment, name: 'second.png' }, target)
  const forged = attachments.readImageRequest({ ...attachment, width: 32 }, target)
  const invalid = forged.then(() => undefined, (error: unknown) => error)
  const [first, second, failure] = await Promise.all([genuine, renamed, invalid])
  expect(first.attachment.name).toBe('first.png')
  expect(second.attachment.name).toBe('second.png')
  expect(failure).toMatchObject({ code: 'ATTACHMENT_CORRUPT' })
})

it('captures queued image limits before a caller mutates its target object', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(128, 64), mediaType: 'image/png' })
  const target = { width: 128, height: 64, maxImageBytes: 1000 }
  const expectedIdentity = requestImageVariantId(attachment, target)
  const pending = attachments.readImageRequest(attachment, target)
  target.maxImageBytes = 100_000
  target.width = 1
  target.height = 1
  const request = await pending
  expect(request.variantId).toBe(expectedIdentity)
  expect(request.bytes).toBeLessThanOrEqual(1000)
  expect(request.width).toBeGreaterThan(1)
  expect(request.height).toBeGreaterThan(1)
  const repeated = await attachments.readImageRequest(attachment, { width: 128, height: 64, maxImageBytes: 1000 })
  expect(request.data).toEqual(repeated.data)
})

it('captures canonical reference metadata before asynchronous image reads begin', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(64, 32), mediaType: 'image/png', name: 'captured.png' })
  const pending = attachments.readImageRequest(attachment, { width: 32, height: 16, maxImageBytes: 1000 })
  attachment.width = 1
  attachment.height = 1
  attachment.name = 'mutated.png'
  const request = await pending
  expect(request.attachment).toMatchObject({ width: 64, height: 32, name: 'captured.png' })
  expect(request).toMatchObject({ width: 32, height: 16 })
})

it('applies both axis caps to real encoded bytes instead of resizing by the source long edge alone', async () => {
  const attachments = await store()
  const attachment = await attachments.saveImage({ data: await noisyImage(128, 64), mediaType: 'image/png' })
  const request = await attachments.readImageRequest(attachment, { width: 128, height: 64, maxWidth: 40, maxHeight: 10, maxBytes: 100_000 })
  expect(request).toMatchObject({ width: 20, height: 10 })
  await expect(sharp(request.data).metadata()).resolves.toMatchObject({ width: 20, height: 10 })
})
