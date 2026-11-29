// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { monaco } from '../src/client/monaco.ts'

vi.hoisted(() => {
  Object.defineProperty(document, 'queryCommandSupported', { configurable: true, value: () => false })
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }))
})

describe('workspace file language associations', () => {
  it.each([
    ['/home/user/.bashrc', 'shell', 'export X=1'],
    ['C:/home/user/.BASHRC', 'shell', '#!/usr/bin/env node'],
    ['/bin/task', 'shell', '#!/usr/bin/env bash\necho ok'],
    ['/bin/python-task', 'python', '\uFEFF#!/usr/bin/env python3\r\nprint(1)'],
    ['/bin/node-task', 'javascript', '#!/usr/bin/env node\nconsole.log(1)'],
    ['/bin/script.PY', 'python', '#!/usr/bin/env bash'],
    ['/folder.ts/notes', 'plaintext', 'ordinary text\n#!/usr/bin/env bash'],
    ['/bin/task.unknown', 'plaintext', 'ordinary text'],
  ])('opens %s as %s', (path, language, text) => {
    const model = monaco.editor.createModel(text, undefined, monaco.Uri.from({ scheme: 'test', path }))
    try {
      expect(model.getLanguageId()).toBe(language)
    } finally {
      model.dispose()
    }
  })
})
