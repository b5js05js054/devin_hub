import { describe, expect, it } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { MenuAction } from '../src/client/types.ts'
import { MenuRegistry } from '../src/client/registry.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

describe('captured context menu actions', () => {
  it('runs against the clicked session even when the caller mutates its target', async () => {
    const selected: string[] = []
    const registry = new MenuRegistry(() => { })
    registry.register({
      id: 'session', target: 'session', order: 1, resolve: target => [{
        id: 'copy', label: target.displayTitle, run: () => { selected.push(target.sessionId) },
      }]
    })
    const target = { kind: 'session' as const, value: { sessionId: 'clicked' as SessionId, displayTitle: 'Clicked' } }
    const menu = registry.resolve(target)
    target.value.sessionId = 'new-selection' as SessionId
    await menu.ready
    expect(menu.source.getSnapshot().map(action => action.label)).toEqual(['Clicked'])
    menu.select(menu.source.getSnapshot()[0]!.id)
    menu.select('session/copy')
    expect(selected).toEqual(['clicked'])
    registry.dispose()
  })
  it('withdraws pending providers without waiting for external work and ignores late actions', async () => {
    const gate = Promise.withResolvers<readonly MenuAction[]>()
    const registry = new MenuRegistry(() => { })
    let aborted = false
    const unregister = registry.register({
      id: 'later', target: 'session', order: 1, resolve: (_target, signal) => {
        signal.addEventListener('abort', () => { aborted = true })
        return gate.promise
      }
    })
    const menu = registry.resolve({ kind: 'session', value: { sessionId: 'clicked' as SessionId, displayTitle: 'Clicked' } })
    unregister()
    await menu.ready
    expect(aborted).toBe(true)
    gate.resolve([{ id: 'late', label: 'Late' }])
    await gate.promise
    expect(menu.source.getSnapshot()).toEqual([])
    expect(registry.registeredKinds.getSnapshot()).toEqual([])
    registry.dispose()
  })

  it('re-resolves observed permissions, orders contributions, and contains failed actions', async () => {
    const allowed = createSnapshotStore(false)
    const failures: (string | undefined)[] = []
    const registry = new MenuRegistry(message => { failures.push(message) })
    registry.register({ id: 'last', target: 'session', order: 20, resolve: () => [{ id: 'last', label: 'Last' }] })
    const remove = registry.register({
      id: 'first', target: 'session', order: 10, observe: () => [allowed], resolve: () => [{
        id: 'copy', label: 'Copy', disabled: !allowed.getSnapshot(), failureLabel: 'Retry copying', run: () => { throw new Error('denied') },
      }]
    })
    const menu = registry.resolve({ kind: 'session', value: { sessionId: 'clicked' as SessionId, displayTitle: 'Clicked' } })
    await menu.ready
    expect(menu.source.getSnapshot().map(action => action.label)).toEqual(['Copy', 'Last'])
    menu.select(menu.source.getSnapshot()[0]!.id)
    expect(failures).toEqual([])
    allowed.set(true)
    menu.select(menu.source.getSnapshot()[0]!.id)
    expect(failures).toEqual(['Retry copying'])
    remove()
    registry.dispose()
  })
})
