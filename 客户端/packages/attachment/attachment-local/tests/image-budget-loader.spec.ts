/** Real Loader attachment lifecycle, with only external model HTTP replaced. */
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { composition, assemble, IMAGE_KEY, providerTransport } from './image-budget-loader.ts'

function imageUrls(value: unknown): string[] {
  if (typeof value === 'string') return value.startsWith('data:image/') ? [value] : []
  if (Array.isArray(value)) return value.flatMap(imageUrls)
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(imageUrls)
  return []
}

it('aborts and settles a pending request transform when its Loader attachment owner unloads', async () => {
  const { ctx, root } = await composition()
  const attachments = ctx.attachments
  const source = new Uint8Array(await sharp({ create: { width: 512, height: 256, channels: 3, background: 'blue' } }).png().toBuffer())
  const ref = await attachments.saveImage({ data: source, mediaType: 'image/png' })
  const owner = [...ctx.loader.entries()].find(entry => entry.options.id === 'images')
  if (owner?.fiber === undefined) throw new Error('Missing Loader attachment owner')
  const pending = attachments.readImageRequest(ref, { width: 128, height: 64, maxImageBytes: 1000 })
  const outcome = pending.then(() => 'completed', (error: unknown) => error)
  try {
    await owner.fiber.dispose()
    await ctx.loader.await()
    expect(ctx.get('attachments')).toBeUndefined()
    expect(await outcome).toMatchObject({ name: 'AttachmentError', code: 'ATTACHMENT_PROJECTION_UNSUPPORTED' })
    await expect(readdir(join(root, 'cache', 'attachments', 'request-images'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(attachments.imageHostPath(ref) ?? '')).resolves.toEqual(Buffer.from(source))
  } finally {
    await outcome
  }
  await owner.update({ disabled: true })
  await owner.update({ disabled: false })
  await ctx.loader.await()
  expect(ctx.attachments).not.toBe(attachments)
  await expect(attachments.readImageRequest(ref, { width: 128, height: 64, maxImageBytes: 1000 }))
    .rejects.toMatchObject({ code: 'ATTACHMENT_PROJECTION_UNSUPPORTED' })
  const resumed = await ctx.attachments.readImageRequest(ref, { width: 128, height: 64, maxImageBytes: 1000 })
  expect(resumed).toMatchObject({ width: 128, height: 64 })
  expect(resumed.bytes).toBeLessThanOrEqual(1000)
})

it('sends real bounded image bytes through both provider callers and reauthorizes cached variants after credential revocation', async () => {
  const transport = providerTransport()
  const { ctx } = await composition()
  const pixels = new Uint8Array(128 * 128 * 3)
  let state = 0x2545f491
  for (let index = 0; index < pixels.length; index++) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    pixels[index] = state & 0xff
  }
  const source = new Uint8Array(await sharp(pixels, { raw: { width: 128, height: 128, channels: 3 } }).png().toBuffer())
  const ref = await ctx.attachments.saveImage({ data: source, mediaType: 'image/png' })
  const canonical = await ctx.attachments.readImage(ref)
  const messages = [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'image', attachment: ref }] })]
  const saved = JSON.stringify(messages)
  await ctx.credentials.set(credentialRef(IMAGE_KEY), 'first-image-key')
  for (const provider of ['deepseek-official', 'image-gateway']) {
    expect((await assemble(ctx, { provider, model: 'vision', messages })).finish).toEqual({ kind: 'stop' })
  }
  expect(transport.uploads).toHaveLength(1)
  const uploaded = transport.uploads[0]
  if (uploaded === undefined) throw new Error('Missing Files upload')
  expect(uploaded.byteLength).toBeLessThanOrEqual(32 * 1024 * 1024)
  await expect(sharp(uploaded).metadata()).resolves.toMatchObject({ width: 128, height: 128, format: 'jpeg' })
  expect(JSON.stringify(transport.deepSeekRequests)).toContain('file-1')
  const urls = imageUrls(transport.piRequests)
  expect(urls).toHaveLength(1)
  const piData = Buffer.from(urls[0]?.split(',')[1] ?? '', 'base64')
  expect(piData.byteLength).toBeLessThanOrEqual(1000)
  expect(piData.byteLength).toBeGreaterThan(0)
  const metadata = await sharp(piData).metadata()
  expect(metadata.width).toBeLessThan(128)
  expect(metadata.height).toBeLessThan(128)
  expect(JSON.stringify(transport.piRequests)).toContain(`request preview ${metadata.width}x${metadata.height}px`)
  const wireCount = transport.keys.length
  await ctx.credentials.unset(credentialRef(IMAGE_KEY))
  for (const provider of ['deepseek-official', 'image-gateway']) {
    expect((await assemble(ctx, { provider, model: 'vision', messages })).finish).toMatchObject({ kind: 'error' })
  }
  expect(transport.keys).toHaveLength(wireCount)
  await ctx.credentials.set(credentialRef(IMAGE_KEY), 'reauthorized-image-key')
  for (const provider of ['deepseek-official', 'image-gateway']) {
    expect((await assemble(ctx, { provider, model: 'vision', messages })).finish).toEqual({ kind: 'stop' })
  }
  expect(transport.keys.slice(wireCount).every(key => key.includes('reauthorized-image-key'))).toBe(true)
  expect(imageUrls(transport.piRequests)[1]).toBe(urls[0])
  expect(JSON.stringify(messages)).toBe(saved)
  await expect(ctx.attachments.readImage(ref)).resolves.toEqual(canonical)
}, 20_000)
