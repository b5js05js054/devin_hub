// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ContextMenus } from '../src/client/types.ts'
import { createMenuStore } from '../src/client/store.ts'
import { MenuOverlay } from '../src/client/View.tsx'
import { createContextMenuBindings } from '../src/client/trigger.ts'

afterEach(cleanup)

it('passes the trigger opener as the public menu options for pointer and keyboard gestures', () => {
  const opened: Parameters<ContextMenus['open']>[2][] = []
  const open: ContextMenus['open'] = (_target, _point, options) => { opened.push(options) }
  const bindings = createContextMenuBindings(open, () => true)
  const target = { kind: 'session' as const, value: { sessionId: 'clicked' as SessionId, displayTitle: 'Clicked' } }
  render(<button {...bindings.getTriggerProps(target, {}, 'session-row')}>Open session menu</button>)
  const trigger = screen.getByRole('button', { name: 'Open session menu' })
  fireEvent.contextMenu(trigger, { clientX: 8, clientY: 12 })
  fireEvent.keyDown(trigger, { key: 'ContextMenu' })
  expect(opened).toEqual([{ opener: 'session-row' }, { opener: 'session-row' }])
})

it('opens a captured target from keyboard and selects the shared menu row', () => {
  const instance = createMenuStore().create()
  const selected: string[] = []
  const bindings = createContextMenuBindings((target, point) => {
    instance.actions.open(target, point)
    if (target.kind !== 'session') throw new Error('expected the captured Session target')
    instance.actions.items([{ id: 'copy', label: target.value.displayTitle }])
  }, () => true)
  function Overlay() {
    return <MenuOverlay useStore={selector => selector(useSyncExternalStore(
      listener => instance.subscribe(listener), () => instance.getSnapshot(),
    ))}
    actions={instance.actions} renderSlot={() => null} close={() => { instance.actions.close() }}
    select={(id) => { selected.push(id); instance.actions.close() }} useCatalog={selector => selector([])} />
  }
  const target = { kind: 'session' as const, value: { sessionId: 'clicked' as SessionId, displayTitle: 'Copy clicked session' } }
  render(<><button {...bindings.getTriggerProps(target)}>Target</button><Overlay /></>)
  const trigger = screen.getByRole('button', { name: 'Target' })
  fireEvent.keyDown(trigger, { key: 'F10', shiftKey: true })
  expect(screen.getByRole('menuitem', { name: 'Copy clicked session' })).toBeDefined()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Copy clicked session' }))
  expect(selected).toEqual(['copy'])
  expect(screen.queryByRole('menu')).toBeNull()
})
