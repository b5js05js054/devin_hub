import type { RequestPermissionRequest } from '@agentclientprotocol/sdk'
import { expect, it } from 'vitest'
import { ReviewPermission } from '../src/review-permission.ts'

const base: RequestPermissionRequest = {
  sessionId: 'own', toolCall: { toolCallId: 'read-1', title: 'Review', kind: 'read', rawInput: { text: 'plain text' } },
  options: [{ kind: 'allow_once', optionId: 'once', name: 'Allow once' }],
}
const no = { outcome: { outcome: 'cancelled' } }

it.each<[string, Partial<RequestPermissionRequest>]>([
  ['execute', { toolCall: { ...base.toolCall, kind: 'execute' } }],
  ['undisplayed arguments', { toolCall: { ...base.toolCall, rawInput: { text: 'part', other: 'concealed' } } }],
  ['ancillary locations', { toolCall: { ...base.toolCall, locations: [{ path: '/unspecified' }] } }],
  ['persistent grants only', { options: [{ kind: 'allow_always', name: 'Always', optionId: 'always' }] }],
  ['ambiguous option IDs', { options: [...base.options, { kind: 'allow_always', name: 'Always', optionId: 'once' }] }],
])('denies %s without retaining an actionable question', async (_label, change) => {
  const box = new ReviewPermission()
  await expect(box.request({ ...base, ...change }, new AbortController().signal, 4096)).resolves.toEqual(no)
  expect(box.display()).toBeUndefined()
})

it('withdraws a question when its request is cancelled, its tool changes or its tool id is reused', async () => {
  const box = new ReviewPermission()
  for (const invalidation of ['abort', 'update', 'reuse']) {
    const controller = new AbortController()
    const answer = box.request(base, controller.signal, 4096)
    const token = /^Approval ([a-f0-9-]+)/u.exec(box.display() ?? '')![1]!
    if (invalidation === 'abort') controller.abort()
    else if (invalidation === 'update') box.withdraw('read-1')
    else await expect(box.request({ ...base, toolCall: { ...base.toolCall, rawInput: { text: 'changed' } } }, controller.signal, 4096)).resolves.toEqual(no)
    expect(box.decide(token, true)).toBe(false)
    await expect(answer).resolves.toEqual(no)
  }
})

it('declines an oversized permission in full', async () => {
  const box = new ReviewPermission()
  await expect(box.request(base, new AbortController().signal, 12)).resolves.toEqual(no)
  expect(box.display()).toBeUndefined()
})

it('withdraws both overlapping questions so a reused wire id cannot inherit a decision', async () => {
  const box = new ReviewPermission()
  const signal = new AbortController().signal
  const first = box.request(base, signal, 4096)
  const token = /^Approval ([a-f0-9-]+)/u.exec(box.display() ?? '')![1]!
  const second = box.request({ ...base, toolCall: { ...base.toolCall, toolCallId: 'different-call' } }, signal, 4096)
  await expect(second).resolves.toEqual(no)
  expect(box.decide(token, true)).toBe(false)
  await expect(first).resolves.toEqual(no)
})
