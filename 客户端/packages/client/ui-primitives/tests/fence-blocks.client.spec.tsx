// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { FenceCodeBlock, FenceMathBlock } from '../src/markdown/FenceBlocks.tsx'
import { markdownLabels } from './labels.client.ts'

afterEach(cleanup)

describe('Markdown fence presets', () => {
  it('preserves real trailing blank lines in a code fence', () => {
    const view = render(<FenceCodeBlock lang="ts" code={'const value = 1\n'} streaming={false} labels={markdownLabels.code} />)
    expect(view.container.querySelector('pre code')?.textContent).toBe('const value = 1\n')
    expect(view.getByRole('button', { name: '复制' })).toBeTruthy()
  })

  it.each(['diff', 'patch'])('renders %s rows with header-selected body tokens and permits a plain-code fallback', (lang) => {
    const code = '--- a/main.ts\n+++ b/main.ts\n@@ -1 +1 @@\n-const oldValue = 1\n+const newValue = 2'
    const view = render(<FenceCodeBlock lang={lang} code={code} streaming={false} labels={markdownLabels.code} diff />)
    expect(view.container.querySelector('pre')?.textContent).toBe(code)
    expect([...view.container.querySelectorAll('pre code > span.line')].map(row => row.textContent))
      .toEqual(['--- a/main.ts', '+++ b/main.ts', '@@ -1 +1 @@', '-const oldValue = 1', '+const newValue = 2'])
    expect(view.container.querySelector('pre code > span.line:nth-of-type(5) span[style*="--shiki-token-keyword"]')).not.toBeNull()
    view.rerender(<FenceCodeBlock lang={lang} code={code} streaming={false} labels={markdownLabels.code} diff={false} />)
    expect(view.container.querySelector('pre')?.textContent).toBe(code)
    expect(view.container.querySelector('pre code > span.line:nth-of-type(5) span[style*="--shiki-token-keyword"]')).toBeNull()
  })

  it('typesets math in place and keeps malformed formulae local', () => {
    const view = render(<><FenceMathBlock code="x^2" /><FenceMathBlock code={'\\frac{1}{'} /><p>Tail</p></>)
    expect(view.container.querySelector('.katex-display')).not.toBeNull()
    expect(view.container.querySelector('.katex-error')?.textContent).toContain('\\frac{1}{')
    expect(view.getByText('Tail')).toBeTruthy()
  })
})
