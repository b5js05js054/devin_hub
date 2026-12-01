import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createIdeStore } from '../src/client/store.ts'

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  })
})

function opened(path = '/w/a.ts', text = 'one') {
  const store = createIdeStore().create()
  store.actions.opened(path, 'a.ts')
  store.actions.fileRead({ path, name: 'a.ts', status: 'ready', baseline: text, disk: text, draft: text, version: 'v1', diskVersion: 'v1', saving: false })
  return store
}

describe('createIdeStore', () => {
  it('starts with the terminal closed and the default layout', () => {
    const state = createIdeStore().create().store.getSnapshot()
    expect(state).toMatchObject({ filesCollapsed: false, agentCollapsed: false, terminalOpen: false, terminalHeight: 240 })
  })

  it('patches only the layout fields it is given', () => {
    const store = createIdeStore().create()
    store.actions.layout({ terminalOpen: true, terminalHeight: 300 })
    expect(store.store.getSnapshot()).toMatchObject({ terminalOpen: true, terminalHeight: 300, filesWidth: 260, agentWidth: 420 })
  })

  it('persists the panel layout and falls back for corrupt storage', () => {
    const store = createIdeStore().create()
    store.actions.layout({ filesCollapsed: true, filesWidth: 300, agentWidth: 500 })
    expect(createIdeStore().create().store.getSnapshot()).toMatchObject({ filesCollapsed: true, filesWidth: 300, agentWidth: 500 })
    localStorage.setItem('dsh.ide.layout', '{broken')
    expect(createIdeStore().create().store.getSnapshot()).toMatchObject({ filesCollapsed: false, filesWidth: 260, agentWidth: 420 })
  })

  it('activates the next tab when the active one closes', () => {
    const store = createIdeStore().create()
    store.actions.opened('/w/a.ts', 'a.ts')
    store.actions.opened('/w/b.ts', 'b.ts')
    store.actions.closed('/w/b.ts')
    const state = store.store.getSnapshot()
    expect(state.tabs).toEqual(['/w/a.ts'])
    expect(state.active).toBe('/w/a.ts')
    expect(state.files['/w/b.ts']).toBeUndefined()
  })

  it('restores only bounded paths, order, active tab and view for the same Session and workspace', () => {
    const first = createIdeStore().create()
    first.actions.rooted('/w', 'session-a')
    first.actions.opened('/w/a.ts', 'a.ts')
    first.actions.fileRead({ path: '/w/a.ts', name: 'a.ts', status: 'ready', baseline: 'secret', disk: 'secret', draft: 'secret unsaved', version: 'v1', diskVersion: 'v1', saving: false })
    first.actions.opened('/w/b.ts', 'b.ts')
    first.actions.activated('/w/a.ts')
    first.actions.viewed('/w/a.ts', { line: 8, column: 3, scrollTop: 40, scrollLeft: 0 })
    const restored = createIdeStore().create()
    restored.actions.rooted('/w', 'session-a')
    expect(restored.getSnapshot()).toMatchObject({ tabs: ['/w/a.ts', '/w/b.ts'], active: '/w/a.ts', views: { '/w/a.ts': { line: 8, column: 3, scrollTop: 40, scrollLeft: 0 } } })
    expect(restored.getSnapshot().files['/w/a.ts']).toMatchObject({ status: 'loading', draft: '', disk: '', baseline: '' })
    const other = createIdeStore().create()
    other.actions.rooted('/w', 'session-b')
    expect(other.getSnapshot().tabs).toEqual([])
    first.actions.rooted('/different', 'session-a')
    expect(first.getSnapshot().tabs).toEqual([])
    first.actions.rooted('/w', 'session-a')
    expect(first.getSnapshot().files['/w/a.ts']?.draft).toBe('secret unsaved')
  })

  it('rejects malformed, out-of-workspace, excessive and content-bearing persisted tab data', () => {
    const key = 'dsh.ide.tabs.v1.session-a.%2Fw'
    localStorage.setItem(key, JSON.stringify({ version: 1, tabs: ['/elsewhere/a.ts', '/w/../secret', '/w/a.ts'], active: '/elsewhere/a.ts', views: { '/w/a.ts': { line: -1, column: 1, scrollTop: 0, scrollLeft: 0 } }, draft: 'never restore' }))
    const store = createIdeStore().create()
    store.actions.rooted('/w', 'session-a')
    expect(store.getSnapshot().tabs).toEqual(['/w/a.ts'])
    expect(store.getSnapshot().active).toBe('/w/a.ts')
    expect(store.getSnapshot().views).toEqual({})
    expect(store.getSnapshot().files['/w/a.ts']?.draft).toBe('')
    localStorage.setItem(key, '{corrupt')
    const corrupt = createIdeStore().create()
    corrupt.actions.rooted('/w', 'session-a')
    expect(corrupt.getSnapshot().tabs).toEqual([])
  })

  it('retains a limited recently-closed path list without its draft', () => {
    const store = opened()
    store.actions.edited('/w/a.ts', 'discarded content')
    store.actions.closed('/w/a.ts')
    expect(store.getSnapshot().recentlyClosed).toEqual(['/w/a.ts'])
    store.actions.opened('/w/a.ts', 'a.ts')
    expect(store.getSnapshot().recentlyClosed).toEqual([])
    expect(store.getSnapshot().files['/w/a.ts']?.draft).toBe('')
  })

  it('steps through bounded locations and drops forward history after a new navigation', () => {
    const store = createIdeStore().create()
    store.actions.opened('/w/a.ts', 'a.ts')
    store.actions.revealed({ path: '/w/a.ts', line: 4, column: 2 })
    store.actions.opened('/w/b.ts', 'b.ts')
    store.actions.historyStepped(-1)
    expect(store.getSnapshot()).toMatchObject({ active: '/w/a.ts', reveal: { path: '/w/a.ts', line: 4, column: 2 } })
    store.actions.historyStepped(1)
    expect(store.getSnapshot().active).toBe('/w/b.ts')
    store.actions.historyStepped(-1)
    store.actions.opened('/w/c.ts', 'c.ts')
    expect(store.getSnapshot().history.at(-1)?.path).toBe('/w/c.ts')
    expect(store.getSnapshot().history.some(location => location.path === '/w/b.ts')).toBe(false)
  })

  it('follows disk changes into an untouched draft', () => {
    const store = opened()
    store.actions.disk('/w/a.ts', 'two', 'v2')
    expect(store.store.getSnapshot().files['/w/a.ts']).toMatchObject({ disk: 'two', draft: 'two', version: 'v2', diskVersion: 'v2', baseline: 'one' })
  })

  it('flags a conflict and keeps the save version behind when the disk changes under unsaved edits', () => {
    const store = opened()
    store.actions.edited('/w/a.ts', 'mine')
    store.actions.disk('/w/a.ts', 'theirs', 'v2')
    expect(store.store.getSnapshot().files['/w/a.ts']).toMatchObject({ disk: 'theirs', draft: 'mine', version: 'v1', diskVersion: 'v2', error: 'stale' })
    // Another reread of the same text does not make the draft current.
    store.actions.disk('/w/a.ts', 'theirs', 'v3')
    expect(store.store.getSnapshot().files['/w/a.ts']).toMatchObject({ version: 'v1', diskVersion: 'v3', error: 'stale' })
  })

  it('moves the save version along when only the version changed under unsaved edits', () => {
    const store = opened()
    store.actions.edited('/w/a.ts', 'mine')
    store.actions.saving('/w/a.ts', false, 'save')
    store.actions.disk('/w/a.ts', 'one', 'v2')
    const file = store.store.getSnapshot().files['/w/a.ts']
    expect(file).toMatchObject({ draft: 'mine', version: 'v2', diskVersion: 'v2' })
    expect(file?.error).toBeUndefined()
  })

  it('settles a conflict by taking the disk text, by typing it, or when the disk catches up with the draft', () => {
    const conflicted = () => {
      const store = opened()
      store.actions.edited('/w/a.ts', 'mine')
      store.actions.disk('/w/a.ts', 'theirs', 'v2')
      return store
    }
    const taken = conflicted()
    taken.actions.draftReset('/w/a.ts')
    expect(taken.store.getSnapshot().files['/w/a.ts']).toMatchObject({ draft: 'theirs', version: 'v2' })
    expect(taken.store.getSnapshot().files['/w/a.ts']?.error).toBeUndefined()
    const typed = conflicted()
    typed.actions.edited('/w/a.ts', 'theirs')
    expect(typed.store.getSnapshot().files['/w/a.ts']).toMatchObject({ version: 'v2' })
    expect(typed.store.getSnapshot().files['/w/a.ts']?.error).toBeUndefined()
    const caughtUp = conflicted()
    caughtUp.actions.disk('/w/a.ts', 'mine', 'v3')
    expect(caughtUp.store.getSnapshot().files['/w/a.ts']).toMatchObject({ draft: 'mine', version: 'v3' })
    expect(caughtUp.store.getSnapshot().files['/w/a.ts']?.error).toBeUndefined()
  })

  it('takes the user\'s own save into the baseline and leaves a later draft unsaved', () => {
    const store = opened()
    store.actions.edited('/w/a.ts', 'mine')
    store.actions.saving('/w/a.ts', 'draft')
    store.actions.edited('/w/a.ts', 'mine and more')
    store.actions.saved('/w/a.ts', 'mine', 'v2', 'one')
    expect(store.store.getSnapshot().files['/w/a.ts']).toMatchObject({
      baseline: 'mine', disk: 'mine', draft: 'mine and more', version: 'v2', diskVersion: 'v2', saving: false,
    })
  })

  it.each([false, true])('keeps a draft edited back to the old disk text during a save (watch first: %s)', (watchFirst) => {
    const path = '/w/a.ts'
    const store = opened(path, 'one')
    store.actions.edited(path, 'two')
    store.actions.saving(path, 'draft')
    store.actions.edited(path, 'one')
    if (watchFirst) store.actions.disk(path, 'two', 'v2')
    store.actions.saved(path, 'two', 'v2', 'one')
    expect(store.getSnapshot().files[path]).toMatchObject({ disk: 'two', draft: 'one', version: 'v2', saving: false })
  })

  it('reaches the same state when the reread of a save arrives before the save result', () => {
    const store = opened()
    store.actions.edited('/w/a.ts', 'mine')
    store.actions.saving('/w/a.ts', 'draft')
    store.actions.edited('/w/a.ts', 'mine and more')
    store.actions.disk('/w/a.ts', 'mine', 'v2')
    expect(store.store.getSnapshot().files['/w/a.ts']?.error).toBeUndefined()
    store.actions.saved('/w/a.ts', 'mine', 'v2', 'one')
    const file = store.store.getSnapshot().files['/w/a.ts']
    expect(file).toMatchObject({ baseline: 'mine', disk: 'mine', draft: 'mine and more', version: 'v2', diskVersion: 'v2', saving: false })
    expect(file?.error).toBeUndefined()
  })

  it('keeps an untouched Agent block pending across the user\'s own save', () => {
    const lines = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`)
    const baseline = lines.join('\n')
    const agent = baseline.replace('line 3', 'AGENT 3')
    const store = opened('/w/a.ts', baseline)
    store.actions.disk('/w/a.ts', agent, 'v2')
    const mine = agent.replace('line 25', 'MINE 25')
    store.actions.edited('/w/a.ts', mine)
    store.actions.saved('/w/a.ts', mine, 'v3', agent)
    expect(store.store.getSnapshot().files['/w/a.ts']).toMatchObject({ baseline: baseline.replace('line 25', 'MINE 25'), disk: mine, draft: mine })
  })

  it('lets a clean draft follow a review write and keeps the baseline', () => {
    const store = opened()
    store.actions.disk('/w/a.ts', 'agent', 'v2')
    store.actions.saved('/w/a.ts', 'one', 'v3', undefined)
    expect(store.store.getSnapshot().files['/w/a.ts']).toMatchObject({ baseline: 'one', disk: 'one', draft: 'one', version: 'v3' })
  })

  it('keeps an opened file on screen when a reread fails, and fails a file that was never read', () => {
    const store = opened()
    store.actions.edited('/w/a.ts', 'mine')
    store.actions.fileFailed('/w/a.ts')
    expect(store.store.getSnapshot().files['/w/a.ts']).toMatchObject({ status: 'ready', draft: 'mine', error: 'read' })
    store.actions.opened('/w/b.ts', 'b.ts')
    store.actions.fileFailed('/w/b.ts')
    expect(store.store.getSnapshot().files['/w/b.ts']).toMatchObject({ status: 'failed', error: 'read' })
  })

  it('ignores a file read that arrives after its tab closed', () => {
    const store = createIdeStore().create()
    store.actions.fileRead({ path: '/w/gone.ts', name: 'gone.ts', status: 'ready', baseline: '', disk: '', draft: '', version: 'v1', diskVersion: 'v1', saving: false })
    expect(store.store.getSnapshot().files).toEqual({})
  })
})
