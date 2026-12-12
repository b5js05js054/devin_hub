// @vitest-environment jsdom
/** Notifications consume the real authenticated account APIs, never a notification-provider test double. */
import { act, cleanup, fireEvent } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { platformClient } from './platform-client-fixture.tsx'

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

function paintedCards() {
  const frames = new Map<number, FrameRequestCallback>()
  let next = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++next, callback); return next })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
  vi.stubGlobal('IntersectionObserver', class implements IntersectionObserver {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element): void {
      this.callback([{ target, isIntersecting: true, intersectionRatio: 1, time: 0,
        boundingClientRect: target.getBoundingClientRect(), intersectionRect: target.getBoundingClientRect(), rootBounds: null }], this)
    }
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
  })
  return async () => {
    await act(async () => {
      for (const [id, frame] of [...frames]) { frames.delete(id); frame(performance.now()) }
    })
  }
}

it('reads account notices only after a real stored grant and clears them on sign-out and Client disposal', async () => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  paintedCards()
  const fixture = await platformClient()
  expect(await fixture.ctx.remote.account.getState()).toMatchObject({ ok: true, value: { status: 'signed-out' } })
  expect(fixture.requests).toEqual([])
  await act(async () => { await fixture.grant() })
  expect(await fixture.view.findByRole('heading', { name: 'Account news' })).toBeTruthy()
  const list = fixture.requests.find(value => value.url.startsWith('/api/v0/users/notifications/list'))
  expect(list).toMatchObject({ origin: 'harness', headers: { 'x-dsh-auth-token': 'fixture-notification-grant', 'x-client-locale': 'en_US' } })
  await act(async () => { await fixture.ctx.remote.account.signOut({ version: '0.0.0-test', locale: 'en', timezoneOffsetSeconds: 0 }) })
  await expect.poll(() => fixture.view.queryByRole('heading')).toBeNull()
  expect(fixture.requests.some(value => value.body.includes('dismissed'))).toBe(false)
  await act(async () => { await fixture.entry().dispose() })
  expect(fixture.ctx.slots.entries('settings.launcher.notifications')).toHaveLength(0)
})

it('refreshes server copy on locale change and opens account actions without consuming the card', async () => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  paintedCards()
  const fixture = await platformClient()
  await act(async () => { await fixture.grant() })
  expect(await fixture.view.findByRole('heading', { name: 'Account news' })).toBeTruthy()
  fireEvent.click(fixture.view.getByRole('button', { name: 'Account' }))
  expect(fixture.opened()).toBe(1)
  expect(fixture.view.getByRole('heading', { name: 'Account news' })).toBeTruthy()
  await expect.poll(() => fixture.requests.filter(value => value.body.includes('cta_clicked')).length).toBe(1)
  fixture.setContent({ id: 'notice /?中文', created_at: '2026-12-01T12:00:00Z', display_until: null,
    title: '账号消息', body: '服务端正文', actions: [] })
  await act(async () => { fixture.ctx.locale.setLocale('zh') })
  expect(await fixture.view.findByRole('heading', { name: '账号消息' })).toBeTruthy()
  expect(fixture.requests.filter(value => value.url.startsWith('/api/v0/users/notifications/list'))).toHaveLength(1)
  const content = fixture.requests.find(value => value.url.startsWith('/api/v0/users/notifications/content'))
  expect(content === undefined ? undefined : new URL(content.url, 'http://fixture.invalid').searchParams.get('id')).toBe('notice /?中文')
  fireEvent.click(fixture.view.getByRole('button', { name: '关闭通知' }))
  await expect.poll(() => fixture.requests.filter(value => value.body.includes('dismissed')).length).toBe(1)
  expect(fixture.view.queryByRole('heading')).toBeNull()
})

it('reports one displayed frame, retains an omitted foreground card, and obeys the server polling delay', async () => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  const present = paintedCards()
  const fixture = await platformClient()
  fixture.setList({ next_poll_after: 0.02, notifications: [{ id: 'notice', created_at: '2026-12-01T12:00:00Z',
    display_until: null, title: 'Retained card', body: 'Plain text', actions: [] }] })
  const next = fixture.holdNext('/api/v0/users/notifications/list')
  await act(async () => { await fixture.grant() })
  await expect.poll(() => fixture.requests.filter(value => value.url.startsWith('/api/v0/users/notifications/list')).length).toBe(1)
  await next.entered
  next.release()
  expect(await fixture.view.findByRole('heading', { name: 'Retained card' })).toBeTruthy()
  expect(fixture.requests.filter(value => value.body.includes('displayed'))).toHaveLength(0)
  await present()
  await expect.poll(() => fixture.requests.filter(value => value.body.includes('displayed')).length).toBe(1)
  fixture.setList({ next_poll_after: 37, notifications: [] })
  await expect.poll(() => fixture.requests.filter(value => value.url.startsWith('/api/v0/users/notifications/list')).length).toBeGreaterThanOrEqual(2)
  expect(fixture.view.getByRole('heading', { name: 'Retained card' })).toBeTruthy()
  await act(async () => { fixture.ctx.locale.setLocale('zh') })
  await present()
  expect(fixture.requests.filter(value => value.body.includes('displayed'))).toHaveLength(1)
})

it('shows a read failure with retry and ignores a pending old-account list after sign-out', async () => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  const fixture = await platformClient()
  fixture.setResponse('/api/v0/users/notifications/list', {}, 503)
  await act(async () => { await fixture.grant() })
  expect(await fixture.view.findByRole('alert')).toHaveProperty('textContent', 'Could not read account notifications. Try again.')
  fixture.setList({ next_poll_after: 37, notifications: [] })
  const held = fixture.holdNext('/api/v0/users/notifications/list')
  fireEvent.click(fixture.view.getByRole('button', { name: 'Retry' }))
  await held.entered
  await act(async () => { await fixture.ctx.remote.account.signOut({ version: '0.0.0-test', locale: 'en', timezoneOffsetSeconds: 0 }) })
  await held.closed
  held.release()
  expect(fixture.view.queryByRole('heading')).toBeNull()
  expect(fixture.requests.some(value => value.body.includes('dismissed'))).toBe(false)
})
