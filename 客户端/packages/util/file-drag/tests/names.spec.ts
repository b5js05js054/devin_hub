import { expect, it } from 'vitest'
import { resolveDragFileName } from '../src/index.ts'
it('keeps original-compatible suffixes and sanitizes OS filenames without touching content', () => {
  expect(resolveDragFileName({ name: '../CON.JPG', mediaType: 'image/png' })).toBe('_CON.png')
  expect(resolveDragFileName({ name: 'photo.jpeg', mediaType: 'image/jpeg' })).toBe('photo.jpeg')
  expect(resolveDragFileName({ name: 'report.custom', mediaType: 'application/x-original' })).toBe('report.custom')
  expect(new TextEncoder().encode(resolveDragFileName({ name: '图'.repeat(120) + '.png', mediaType: 'image/png' })).length).toBeLessThanOrEqual(255)
})
