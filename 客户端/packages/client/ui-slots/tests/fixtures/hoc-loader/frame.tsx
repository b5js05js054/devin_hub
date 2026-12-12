/** Test-only declaration owner loaded after its external Hoc contribution. */
import { useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsRenderSlots, StandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'hoc.loader.body': { kind: 'hoc'; scope: 'root'; owner: { label: string } }
  }
}

function Frame({ renderSlot }: PropsRenderSlots<'hoc.loader.body'>) {
  const [label, setLabel] = useState('first')
  return <>
    <button onClick={() => setLabel('second')}>Update content</button>
    <main>{renderSlot('hoc.loader.body', { label }, { entryKey: 'code', children: <code>{label}</code> })}</main>
  </>
}

export const inject = ['slots']

export function apply(ctx: Context): void {
  // The renderer root inherits a session-maybe scope even when this fixture has no sessions.
  const absent: StandardSourceBinding = { key: undefined, hooks: {}, keyedHooks: {}, props: {} }
  const current = { getSnapshot: () => absent, subscribe: () => () => {} }
  ctx.slots.installScope('session', { current, bindingSource: () => current })
  ctx.slots.register({ name: 'root', children: { 'hoc.loader.body': { kind: 'hoc', scope: 'root' } } }, Frame)
}
