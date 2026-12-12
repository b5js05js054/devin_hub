/** Code and math presets for one Markdown fence; the hosting document owns spacing. */
import type { ReactNode } from 'react'
import { CodeBlock } from './CodeBlock.tsx'
import { renderTexToReact } from './katex.tsx'
import type { MarkdownCodeLabels } from './render.tsx'

/** Inputs for a code fence rendered at its original document position. */
export interface FenceCodeBlockProps {
  /** Grammar hint and banner text; omitted renders plain code. */
  lang?: string | undefined
  /** Authored body without the fence's closing newline. */
  code: string
  /** The document is still streaming, so the body may grow. */
  streaming: boolean
  /** Localized code-block chrome. */
  labels: MarkdownCodeLabels
  /** Unified-diff rows; omitted follows the language, false keeps ordinary source. */
  diff?: boolean | undefined
}

/**
 * Render a code fence without dropping an authored trailing blank line.
 * @param props - Language, body, streaming state, and localized chrome.
 * @returns The shared code block, positioned by its host.
 */
export function FenceCodeBlock({ lang, code, streaming, labels, diff }: FenceCodeBlockProps): ReactNode {
  return <CodeBlock code={`${code}\n`} lang={lang} streaming={streaming} diff={diff}
    copyLabel={labels.copyLabel} copiedLabel={labels.copiedLabel} toolbarLabels={labels.toolbarLabels} />
}

/**
 * Render a settled math fence as display TeX.
 * @param props - Authored body without the fence's closing newline.
 * @returns Typeset math, or the existing local KaTeX error display.
 */
export function FenceMathBlock({ code }: { code: string }): ReactNode {
  return <>{renderTexToReact(`${code}\n`, true)}</>
}
