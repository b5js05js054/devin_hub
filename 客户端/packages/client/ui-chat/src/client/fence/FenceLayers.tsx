/** Chat language layers for display math and unified-diff fences. */
import { useMemo, type ReactNode } from 'react'
import { FenceCodeBlock, FenceMathBlock } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { markdownLabels } from '../markdown-labels.ts'

/** The fence's Session props and next inner content. */
export type MathFenceLayerProps = PropsRuntime<'conversation.chat.markdown.fence'>

/** The fence's Session props and Chat locale seat. */
export type DiffFenceLayerProps = PropsRuntime<'conversation.chat.markdown.fence'> & PropsLocale<'chat'>

/**
 * Keep partial formulas as source until the document settles.
 * @param props - Authored formula, streaming state, and inner code block.
 * @returns Display TeX after settlement, otherwise the inner content.
 */
export function MathFenceLayer({ code, streaming, children }: MathFenceLayerProps): ReactNode {
  return streaming ? children : <FenceMathBlock code={code} />
}

/**
 * Render unified-diff rows without changing the authored source.
 * @param props - Fence source, language, streaming state, and Chat locale seat.
 * @returns The localized diff code block.
 */
export function DiffFenceLayer({ lang, code, streaming, t }: DiffFenceLayerProps): ReactNode {
  const labels = useMemo(() => markdownLabels(t).code, [t])
  return <FenceCodeBlock lang={lang} code={code} streaming={streaming} labels={labels} diff />
}
