/** Actual SDK socket requests retain tool policy, cancellation and byte limits. */
import { expect, it } from 'vitest'
import { fixture } from './fixtures/host.ts'

it('denies application observation when the client cannot elicit consent', { timeout: 30000 }, async () => {
  const f = await fixture({ consent: 'elicit' })
  const result = await f.run('await cua.getApp("17")')
  expect(result.isError).toBe(true)
  expect(JSON.stringify(result)).toContain('APP_ACCESS_DENIED')
  expect((await f.audit()).filter(row => row.event === 'call').map(row => row.method)).toEqual(['getApp'])
})

it('surfaces permission denial and uncertain input without replaying either action', { timeout: 30000 }, async () => {
  const f = await fixture()
  expect((await f.run('var app = await cua.getApp("17"); var win = await app.getWindow(7);')).isError).not.toBe(true)
  const denied = await f.run('await win.click(7)')
  expect(denied.isError).toBe(true)
  expect(JSON.stringify(denied)).toContain('PERMISSION_DENIED')
  const unknown = await f.run('await win.click(8)')
  expect(unknown.isError).toBe(true)
  expect(JSON.stringify(unknown)).toContain('OUTCOME_UNKNOWN')
  expect(JSON.stringify(await f.run('console.log(await win.getAXState({emit:false}))'))).toContain('Count: 1')
  expect((await f.audit()).filter(row => row.method === 'click').map(row => row.params?.elementIndex)).toEqual([7, 8])
})

it('reset cancels active and already queued programs before later input can begin', { timeout: 30000 }, async () => {
  const f = await fixture()
  let earlyResult: string | undefined
  const first = f.run('await cua.listApps({emit:false}); await new Promise(() => {});')
  void first.then(result => { earlyResult = JSON.stringify(result) }, error => { earlyResult = String(error) })
  await expect.poll(async () => earlyResult === undefined
    ? (await f.audit()).some(row => row.method === 'listApps') ? 'ready' : 'waiting'
    : 'program settled before readiness: ' + earlyResult, { timeout: 10000 }).toBe('ready')
  const queued = f.run('await cua.listApps({emit:false}); console.log("queued program ran")')
  const reset = f.reset()
  const [firstResult, queuedResult, resetResult] = await Promise.all([first, queued, reset])
  expect(firstResult.isError).toBe(true)
  expect(queuedResult.isError).toBe(true)
  expect(resetResult.isError).not.toBe(true)
  expect((await f.audit()).filter(row => row.method === 'listApps')).toHaveLength(1)
  expect(JSON.stringify(await f.run('console.log(typeof app)'))).toContain('undefined')
})

it('reports retained-state loss after client cancellation before accepting further input', { timeout: 30000 }, async () => {
  const f = await fixture()
  const controller = new AbortController()
  let earlyResult: string | undefined
  const pending = f.run('var oldState = 42; await cua.listApps({emit:false}); await new Promise(() => {});', controller.signal)
  void pending.then(result => { earlyResult = JSON.stringify(result) }, error => { earlyResult = String(error) })
  const rejected = expect(pending).rejects.toThrow()
  await expect.poll(async () => earlyResult === undefined
    ? (await f.audit()).some(row => row.method === 'listApps') ? 'ready' : 'waiting'
    : 'program settled before readiness: ' + earlyResult, { timeout: 10000 }).toBe('ready')
  controller.abort()
  await rejected
  const next = await f.run('console.log(typeof oldState)')
  expect(JSON.stringify(next)).toContain('undefined')
  expect(JSON.stringify(next)).toContain('Retained variables were lost')
  expect((await f.audit()).filter(row => row.method === 'listApps')).toHaveLength(1)
})

it('bounds submitted code using UTF-8 bytes and admits the exact limit', { timeout: 30000 }, async () => {
  const exact = 'console.log("界")'
  const f = await fixture({ maxCodeBytes: Buffer.byteLength(exact, 'utf8') })
  expect((await f.run(exact)).isError).not.toBe(true)
  const over = await f.run(exact + ' ')
  expect(over.isError).toBe(true)
  expect(JSON.stringify(over)).toContain('CUA_CODE_LIMIT')
})

it('bounds the complete emitted result and reports that actions may already have happened', { timeout: 30000 }, async () => {
  const f = await fixture({ maxResultBytes: 1024 })
  const result = await f.run('console.log("界".repeat(1024))')
  expect(result.isError).toBe(true)
  expect(JSON.stringify(result)).toContain('CUA_RESULT_LIMIT')
  expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(1024)
})
