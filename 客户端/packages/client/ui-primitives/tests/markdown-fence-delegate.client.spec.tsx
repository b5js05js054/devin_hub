// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MarkdownDelegateProvider, type MarkdownDelegateFenceInfo } from '../src/markdown/MarkdownDelegate.tsx'
import { MarkdownText } from '../src/markdown/MarkdownText.tsx'
import { markdownLabels } from './labels.client.ts'

afterEach(cleanup)

function renderFence({ lang, code, meta, streaming }: MarkdownDelegateFenceInfo) {
  return <figure aria-label={lang}><figcaption>{meta}</figcaption><pre>{code}</pre><output>{String(streaming)}</output></figure>
}

describe('Markdown fence delegation', () => {
  it('renders a language fence through the owner with normalized language, authored meta, and exact body', () => {
    const view = render(
      <MarkdownDelegateProvider renderCode={renderFence}>
        <MarkdownText text={'Before\n\n```C++ title="example"\nint value = 1;\n\n```\n\nAfter'} labels={markdownLabels} />
      </MarkdownDelegateProvider>,
    )
    const fence = view.getByRole('figure', { name: 'c' })
    expect(fence.querySelector('figcaption')?.textContent).toBe('title="example"')
    expect(fence.querySelector('pre')?.textContent).toBe('int value = 1;\n')
    expect(fence.querySelector('output')?.textContent).toBe('false')
    expect(view.getByText('Before')).toBeTruthy()
    expect(view.getByText('After')).toBeTruthy()
    expect(view.queryByRole('button', { name: '复制' })).toBeNull()
  })

  it.each([false, true])('leaves empty and unlabelled fences to built-in rendering (streaming: %s)', (streaming) => {
    const view = render(
      <MarkdownDelegateProvider renderCode={renderFence}>
        <MarkdownText text={'```ts\n```\n\n```\nplain\n```\n\n    indented'} streaming={streaming} labels={markdownLabels} />
      </MarkdownDelegateProvider>,
    )
    expect(view.queryByRole('figure')).toBeNull()
    expect([...view.container.querySelectorAll('pre code')].map(code => code.textContent)).toEqual(['', 'plain', 'indented'])
  })

  it('updates the delegate of cached frozen fences without changing the Markdown source', () => {
    const text = '```ts\nconst value = 1\n```\n\nSecond\n\nThird\n\nFourth'
    const view = render(<MarkdownDelegateProvider renderCode={renderFence}>
      <MarkdownText text={text} streaming labels={markdownLabels} />
    </MarkdownDelegateProvider>)
    expect(view.getByRole('figure', { name: 'ts' }).querySelector('output')?.textContent).toBe('true')
    view.rerender(<MarkdownDelegateProvider renderCode={fence => <article aria-label={fence.lang}>{fence.code}</article>}>
      <MarkdownText text={text} streaming labels={markdownLabels} />
    </MarkdownDelegateProvider>)
    expect(view.queryByRole('figure')).toBeNull()
    expect(view.getByRole('article', { name: 'ts' }).textContent).toBe('const value = 1')
    view.rerender(<MarkdownDelegateProvider>
      <MarkdownText text={text} streaming labels={markdownLabels} />
    </MarkdownDelegateProvider>)
    expect(view.queryByRole('article')).toBeNull()
    expect(view.container.querySelector('pre code')?.textContent).toBe('const value = 1')
  })
})
