/** Offline publication backend used only by dsh launcher acceptance. */
import type { Context } from '@deepseek-ai/cordis'
import { appendFile } from 'node:fs/promises'
import type { DesktopPublisherBackend } from '../../src/index.ts'
export const name = 'publisher-fixture-backend'
/** @param ctx - Loader context. */
export function apply(ctx: Context): void {
  const marker = process.env.PUBLISHER_FIXTURE_MARKER
  if (marker === undefined) throw new Error('fixture marker missing')
  const backend: DesktopPublisherBackend = {
    async prepare() { return { approval: 'fixture-checked', identity: { version: '0.2.2-rc.7' } } },
    async publish() { await appendFile(marker, 'published\n'); return { status: 'complete' } },
  }
  ctx.provide('desktopPublisherBackend', backend)
}
