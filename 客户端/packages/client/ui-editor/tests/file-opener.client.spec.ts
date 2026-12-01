import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { absoluteFileAddress, sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { createIdeStore } from '../src/client/store.ts'
import { openIdeFile } from '../src/client/file-opener.ts'

function target(root: string) {
  const handle = createIdeStore().create()
  handle.actions.rooted(root)
  return { handle, face: { openFile: handle.actions.opened, revealLocation: handle.actions.revealed } }
}

describe('IDE file navigation', () => {
  it('reveals explicit options in the addressed Session without reading URL query or fragment positions', () => {
    const a = target('/a')
    const b = target('/b')
    const faces = new Map([[('a' as SessionId), a.face], [('b' as SessionId), b.face]])
    expect(openIdeFile(`${sessionFileAddress('a', 'main.ts')}?line=99#L99`, { line: 2, column: 3, endLine: 4, endColumn: 1 }, faces, 'b' as SessionId, id => id === 'a' ? '/a' : '/b')).toBe(true)
    expect(a.handle.getSnapshot()).toMatchObject({ active: '/a/main.ts', reveal: { path: '/a/main.ts', line: 2, column: 3, endLine: 4, endColumn: 1 } })
    expect(b.handle.getSnapshot().tabs).toEqual([])
  })

  it('never redirects an absent Session to a retained one and uses the mounted owner for global files', () => {
    const a = target('/a')
    const b = target('/b')
    const faces = new Map([[('a' as SessionId), a.face], [('b' as SessionId), b.face]])
    expect(openIdeFile(sessionFileAddress('missing', 'secret.ts'), undefined, faces, 'a' as SessionId, () => '/a')).toBe(false)
    expect(openIdeFile(absoluteFileAddress('/a/global.ts'), undefined, faces, 'a' as SessionId, () => '/a')).toBe(true)
    expect(a.handle.getSnapshot().active).toBe('/a/global.ts')
    expect(b.handle.getSnapshot().tabs).toEqual([])
    expect(a.handle.getSnapshot().reveal).toBeUndefined()
  })
})
