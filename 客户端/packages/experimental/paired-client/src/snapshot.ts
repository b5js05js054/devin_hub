/** A bounded text-only view of a single Session's current conversation. */
import type { SessionSurfaceSnapshot } from '@deepseek-ai/dsh-session-query'
import type { VisibleLine } from './types.ts'

/**
 * Read the latest user-authored and assistant text in display order. Excludes inherited history.
 * @param cut - one atomic surface from the Host session query service.
 * @returns up to 80 rows and 48 Ki UTF-16 code units of conversation text.
 */
export function visibleLines(cut: SessionSurfaceSnapshot): VisibleLine[] {
  const lines: VisibleLine[] = []
  let budget = 48 * 1024
  if (cut.session.origin === 'subagent') return lines
  for (let index = cut.events.length - 1; index >= 0 && lines.length < 80 && budget > 0; index--) {
    const event = cut.events[index]!
    if (event.seq < cut.inheritedEventCount) continue
    if (event.type !== 'assistant/message' && (event.type !== 'user/message' || event.data.source.kind !== 'user')) continue
    const content = event.type === 'assistant/message' ? event.data.message.content : event.data.content
    let text = ''
    for (const part of content) {
      if (part.type !== 'text' || !part.text) continue
      const remaining = Math.min(8192, budget) - text.length
      if (remaining <= 0) break
      text += ((text ? '\n' : '') + part.text.slice(0, remaining)).slice(0, remaining)
    }
    if (!text.trim()) continue
    lines.push({ seq: event.seq, role: event.type === 'assistant/message' ? 'assistant' : 'user', text })
    budget -= text.length
  }
  return lines.reverse()
}
