// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { Component, useState, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PropsRenderSlots, PropsRuntime, StandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots'
import { SlotRegistry } from '../src/client/registry.ts'
import { createSlotRenderer } from '../src/client/scoped-slots.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'spec.hoc.fence': { kind: 'hoc'; scope: 'root'; owner: { code: string } }
  }
}

type FenceProps = PropsRuntime<'spec.hoc.fence'>
type FrameProps = PropsRenderSlots<'spec.hoc.fence'>

function Frame({ renderSlot }: FrameProps) {
  const [code, setCode] = useState('bad')
  const [occurrence, setOccurrence] = useState(0)
  return <>
    <button onClick={() => { setCode('recovered') }}>Update</button>
    <button onClick={() => { setOccurrence(value => value + 1) }}>Remount</button>
    <section aria-label="first" key={occurrence}>{renderSlot('spec.hoc.fence', { code }, { entryKey: 'ts', children: <code>{code}</code> })}</section>
    <section aria-label="second">{renderSlot('spec.hoc.fence', { code: 'healthy' }, { entryKey: 'ts', children: <code>healthy</code> })}</section>
  </>
}

function Wrapper({ code, children }: FenceProps) {
  return <figure aria-label={code}>{children}</figure>
}

function OuterWrapper({ children }: FenceProps) {
  return <article aria-label="outer">{children}</article>
}

function WildcardWrapper({ children }: FenceProps) {
  return <aside aria-label="wildcard">{children}</aside>
}

function CrashingWrapper({ code, children }: FenceProps) {
  if (code === 'bad') throw new Error('fixture fence failure')
  return <figure aria-label={code}>{children}</figure>
}

const contentFailure = new Error('fixture content failure')

function Content({ failing }: { failing: boolean }) {
  if (failing) throw contentFailure
  return <code>Content</code>
}

class OwnerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true } }
  override render(): ReactNode {
    return this.state.failed ? <p>Owner recovered content</p> : this.props.children
  }
}

function ContentFrame({ renderSlot }: FrameProps) {
  const [failing, setFailing] = useState(false)
  return <>
    <button onClick={() => { setFailing(true) }}>Fail content</button>
    <OwnerBoundary>{renderSlot('spec.hoc.fence', { code: 'content' }, { entryKey: 'ts', children: <Content failing={failing} /> })}</OwnerBoundary>
  </>
}

const contexts: Context[] = []
afterEach(async () => {
  cleanup()
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  vi.restoreAllMocks()
})

async function boot(FrameComponent = Frame) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry)
  const slots = ctx.slots
  const absent: StandardSourceBinding = { key: undefined, props: {}, hooks: {}, keyedHooks: {} }
  const source = { getSnapshot: () => absent, subscribe: () => () => {} }
  slots.installScope('session', { current: source, bindingSource: () => source })
  slots.install(createSlotRenderer())
  slots.register({ name: 'root', children: { 'spec.hoc.fence': { kind: 'hoc', scope: 'root' } } }, FrameComponent)
  return slots
}

describe('Hoc slot rendering', () => {
  it('leaves wrapped content failures to the owner without reporting a healthy layer as crashed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const slots = await boot(ContentFrame)
    slots.register({ name: 'spec.hoc.fence', key: 'ts', id: 'code' }, Wrapper)
    const failedKeys: string[] = []
    const dispose = slots.onEntryError((key) => { failedKeys.push(key) })
    const view = render(<>{slots.renderSlot('root', {})}</>)
    fireEvent.click(view.getByRole('button', { name: 'Fail content' }))
    expect(view.getByText('Owner recovered content')).toBeTruthy()
    expect(failedKeys).toEqual([])
    dispose()
  })

  it('nests matching layers by order and replaces only the same wildcard id', async () => {
    const slots = await boot()
    slots.register({ name: 'spec.hoc.fence', id: 'outer', order: -10 }, OuterWrapper)
    slots.register({ name: 'spec.hoc.fence', id: 'body' }, WildcardWrapper)
    slots.register({ name: 'spec.hoc.fence', key: 'ts', id: 'body' }, Wrapper)
    slots.register({ name: 'spec.hoc.fence', key: 'python', id: 'other' }, WildcardWrapper)
    const view = render(<>{slots.renderSlot('root', {})}</>)
    expect(view.queryByRole('complementary')).toBeNull()
    const first = view.getByRole('region', { name: 'first' })
    expect(first.querySelector('article > figure > code')?.textContent).toBe('bad')
  })

  it('wraps owner children in the registered language layer and restores them after disposal', async () => {
    const slots = await boot()
    const dispose = slots.register({ name: 'spec.hoc.fence', key: 'ts', id: 'code' }, Wrapper)
    const view = render(<>{slots.renderSlot('root', {})}</>)
    expect(view.getByRole('figure', { name: 'bad' }).querySelector('code')?.textContent).toBe('bad')
    expect(view.getByRole('figure', { name: 'healthy' }).querySelector('code')?.textContent).toBe('healthy')
    await act(async () => { dispose() })
    expect(view.queryByRole('figure')).toBeNull()
    expect(view.getByRole('region', { name: 'first' }).textContent).toBe('bad')
    expect(view.getByRole('region', { name: 'second' }).textContent).toBe('healthy')
  })

  it('keeps a crashing instance on its current children until remount without retiring sibling layers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const slots = await boot()
    slots.register({ name: 'spec.hoc.fence', key: 'ts', id: 'code' }, CrashingWrapper)
    const view = render(<>{slots.renderSlot('root', {})}</>)
    expect(view.getByRole('region', { name: 'first' }).textContent).toBe('bad')
    expect(view.getByRole('figure', { name: 'healthy' }).querySelector('code')?.textContent).toBe('healthy')
    fireEvent.click(view.getByRole('button', { name: 'Update' }))
    expect(view.getByRole('region', { name: 'first' }).textContent).toBe('recovered')
    expect(view.queryByRole('figure', { name: 'recovered' })).toBeNull()
    expect(view.getByRole('figure', { name: 'healthy' })).toBeTruthy()
    let unrelated = () => {}
    await act(async () => { unrelated = slots.register({ name: 'spec.hoc.fence', key: 'python', id: 'other' }, Wrapper) })
    expect(view.queryByRole('figure', { name: 'recovered' })).toBeNull()
    await act(async () => { unrelated() })
    expect(view.queryByRole('figure', { name: 'recovered' })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: 'Remount' }))
    expect(view.getByRole('figure', { name: 'recovered' }).querySelector('code')?.textContent).toBe('recovered')
  })
})
