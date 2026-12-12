/** Execute the anonymous document script without mounting the authenticated Client application. */
import { JSDOM } from 'jsdom'
import { afterEach, expect, it, vi } from 'vitest'
import { loginPage } from '../src/login-page.ts'

const pages: JSDOM[] = []
afterEach(() => { for (const page of pages.splice(0)) page.window.close() })

function page(path = '/', exchange: typeof fetch = async () => new Response(null, { status: 503 })) {
  const dom = new JSDOM(loginPage(), { url: `http://remote.invalid${path}`, runScripts: 'outside-only' })
  pages.push(dom)
  const hashes: string[] = []
  dom.window.fetch = (input, init) => { hashes.push(dom.window.location.hash); return exchange(input, init) }
  const script = Array.from(dom.window.document.scripts, element => element.textContent).join('\n')
  dom.window.eval(script)
  const action = (text: string): HTMLButtonElement => {
    const button = Array.from(dom.window.document.querySelectorAll('button')).find(element => element.textContent === text)
    expect(button, `anonymous action ${text}`).toBeDefined()
    if (button === undefined) throw new Error(`missing action ${text}`)
    return button
  }
  return { dom, action, hashes }
}

it('removes the QR fragment before exchanging it and leaves pairing available when the invitation was already used', async () => {
  const credential = 'a'.repeat(43)
  const calls: { url: string; body: BodyInit | null | undefined }[] = []
  const { dom, action, hashes } = page(`/?login=qr#${credential}`, async (url, init) => {
    calls.push({ url: String(url), body: init?.body })
    return new Response(null, { status: 410 })
  })
  await vi.waitFor(() => { expect(dom.window.document.querySelector('[role=status]')?.textContent).toMatch(/invalid|expired/u) })
  expect(dom.window.location.hash).toBe('')
  expect(calls).toEqual([{ url: '/?login=qr', body: credential }])
  expect(hashes).toEqual([''])
  expect(dom.window.document.body.textContent).not.toContain(credential)
  expect(action('Request access').disabled).toBe(false)
})

it('uses one private credential for applicant creation and cancellation while displaying only the comparison code', async () => {
  const calls: { url: string; body: Record<string, string> }[] = []
  const { dom, action } = page('/', async (url, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, string>
    calls.push({ url: String(url), body })
    if (String(url).endsWith('/request')) return Response.json({ ...body, code: '23456789', authority: 'http://remote.invalid', sourceIp: '127.0.0.1', expiresInMs: 300000, pollIntervalMs: 60000 })
    return Response.json({ status: 'cancelled' })
  })
  action('Request access').click()
  await vi.waitFor(() => { expect(dom.window.document.body.textContent).toContain('2345 6789') })
  expect(calls).toHaveLength(1)
  expect(calls[0]?.body.id).toMatch(/^[0-9a-f-]{36}$/u)
  expect(calls[0]?.body.secret).toMatch(/^[A-Za-z0-9_-]{43}$/u)
  const secret = calls[0]?.body.secret
  if (secret === undefined) throw new Error('creation omitted private credential')
  expect(dom.window.document.body.textContent).not.toContain(secret)
  action('Cancel request').click()
  await vi.waitFor(() => { expect(dom.window.document.querySelector('[role=status]')?.textContent).toContain('cancelled') })
  expect(calls).toHaveLength(2)
  expect(calls[1]).toEqual({ url: '/pairing/cancel', body: calls[0]?.body })
  dom.window.dispatchEvent(new dom.window.Event('pagehide'))
})

it('retains an applicant credential after an unknown creation outcome and retries without allocating a new identity', async () => {
  const bodies: string[] = []
  let attempt = 0
  const { dom, action } = page('/', async (_url, init) => {
    const body = String(init?.body)
    bodies.push(body)
    if (attempt++ === 0) throw new Error('fixture lost creation response')
    return Response.json({ ...JSON.parse(body), code: 'ABCDEFGH', authority: 'http://remote.invalid', sourceIp: null, expiresInMs: 300000, pollIntervalMs: 60000 })
  })
  action('Request access').click()
  await vi.waitFor(() => { expect(dom.window.document.querySelector('[role=alert]')).not.toBeNull() })
  action('Retry request').click()
  await vi.waitFor(() => { expect(dom.window.document.body.textContent).toContain('ABCD EFGH') })
  expect(bodies).toHaveLength(2)
  expect(bodies[1]).toBe(bodies[0])
  dom.window.dispatchEvent(new dom.window.Event('pagehide'))
})
