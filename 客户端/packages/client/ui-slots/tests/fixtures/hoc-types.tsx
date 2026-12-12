/** Positive and negative public type samples; this module is compiled, never evaluated. */
import type { ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots'
import type { HocRenderOpts, HocShare, PropsRenderSlots, PropsRuntime, RenderOpts, SlotMap } from '@deepseek-ai/dsh-client-ui-slots'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'hoc.types.parent': { kind: 'single'; scope: 'root' }
    'hoc.types.body': { kind: 'hoc'; scope: 'root'; owner: { title: string } }
    'hoc.types.contextual': { kind: 'hoc'; scope: 'root'; hookContext: { id: string } }
    'hoc.types.list': { kind: 'list'; scope: 'root' }
    'hoc.types.keyed': { kind: 'keyed'; scope: 'root'; keyProps: { one: { count: number } } }
    'hoc.types.chain': { kind: 'chain'; scope: 'root'; owner: { count: number } }
  }
}

declare const slots: PropsRenderSlots<'hoc.types.body' | 'hoc.types.parent' | 'hoc.types.contextual' | 'hoc.types.keyed' | 'hoc.types.list' | 'hoc.types.chain'>
declare const core: SlotCore

function Layer({ title, children }: PropsRuntime<'hoc.types.body'>): ReactNode {
  return <section aria-label={title}>{children}</section>
}

function Parent({ renderSlot }: PropsRenderSlots<'hoc.types.body'>): ReactNode {
  return renderSlot('hoc.types.body', { title: 'content' }, { entryKey: 'math', children: <p>raw content</p> })
}

core.register({ name: 'hoc.types.parent', children: { 'hoc.types.body': { kind: 'hoc', scope: 'root' } } }, Parent)
core.register({ name: 'hoc.types.body', id: 'decorate', order: 5, priority: -1 }, Layer)
core.register({ name: 'hoc.types.body', id: 'decorate', key: 'math' }, Layer)
core.register({ name: 'hoc.types.body', id: 'injected', inject: () => ({ prefix: 'prefix' }) },
  ({ children, prefix }: PropsRuntime<'hoc.types.body'> & { prefix: string }) => <article>{prefix}{children}</article>)

const child: HocShare<SlotMap['hoc.types.body']> = { children: 'text' }
const runtimeChild: PropsRuntime<'hoc.types.body'>['children'] = child.children
const options: HocRenderOpts = { entryKey: 'math', children: <p>content</p> }
const erasedOptions: RenderOpts = options
slots.renderSlot('hoc.types.body', { title: 'content' }, options)
slots.renderSlot('hoc.types.body', { title: 'empty' })
slots.renderSlot('hoc.types.contextual', {}, { hookContext: { id: 'context' }, children: null })
slots.renderSlot('hoc.types.parent', {})
slots.renderSlot('hoc.types.list', {}, { only: 'item', fallback: 'empty' })
slots.renderSlot('hoc.types.keyed', { count: 1 }, { entryKey: 'one' })
slots.renderSlotChain('hoc.types.chain', { count: 0 }, { fallback: 'empty' })

// @ts-expect-error -- Every Hoc layer needs an id.
core.register({ name: 'hoc.types.body' }, Layer)
// @ts-expect-error -- Hoc keys are strings.
core.register({ name: 'hoc.types.body', id: 'bad', key: 1 }, Layer)
// @ts-expect-error -- A Hoc layer cannot demand a narrower child type than ReactNode.
core.register({ name: 'hoc.types.body', id: 'bad-child' }, (_props: { title: string; children: number }) => null)
// @ts-expect-error -- No share supplies this required injected member.
core.register({ name: 'hoc.types.body', id: 'bad-inject' }, (_props: PropsRuntime<'hoc.types.body'> & { missing: boolean }) => null)
// @ts-expect-error -- The owner share remains required.
slots.renderSlot('hoc.types.body', {}, options)
// @ts-expect-error -- Hoc composition does not use list filtering.
slots.renderSlot('hoc.types.body', { title: 'content' }, { only: 'decorate' })
// @ts-expect-error -- Children are renderer-owned, not part of the owner share.
slots.renderSlot('hoc.types.body', { title: 'content', children: 'wrong-channel' })
// @ts-expect-error -- A contextual Hoc occurrence still requires its context.
slots.renderSlot('hoc.types.contextual', {}, { children: null })
// @ts-expect-error -- Context values retain their declared type.
slots.renderSlot('hoc.types.contextual', {}, { hookContext: 1, children: null })
// @ts-expect-error -- Existing ordinary slots gain no children render option.
slots.renderSlot('hoc.types.parent', {}, { children: null })
declare const ordinary: PropsRuntime<'hoc.types.parent'>
// @ts-expect-error -- Existing ordinary components gain no framework children prop.
void ordinary.children
// @ts-expect-error -- Existing keyed owner values stay checked.
slots.renderSlot('hoc.types.keyed', {}, { entryKey: 'one' })
// @ts-expect-error -- Chain slots still dispatch only through renderSlotChain.
slots.renderSlot('hoc.types.chain', { count: 1 })

void [runtimeChild, erasedOptions]
