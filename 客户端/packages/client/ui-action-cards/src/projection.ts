/** Pure card admission from committed answers; no actions run during projection. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { ActionCardId } from './types.ts'

const fields = z.record(z.string(), z.json())
const proposal = z.object({ action: z.string().min(1), title: z.string().trim().min(1), brief: z.string().trim().min(1), details: fields })
const id = z.string().min(1).transform(brandString<ActionCardId>)
const card = proposal.extend({ cardId: id, turn: z.number().int().nonnegative() })
const decision = z.object({ cardId: id, action: z.string().min(1), phase: z.string().min(1), data: fields.optional() })
  .transform(({ data, ...receipt }) => data === undefined ? receipt : { ...receipt, data })
const view = z.object({ proposals: z.record(z.string(), card), decisions: z.record(z.string(), decision) })
const stateSchema = z.object({ offers: z.boolean(), ownFrom: z.number(), admittedTurn: z.number().nullable(), view })
type State = z.infer<typeof stateSchema>

declare module '@deepseek-ai/dsh-session-projection/types' { interface SessionProjectionStateMap { actionCards: State } }

/** @param text - committed answer text. @returns first valid card fields; fenced examples inside other fences are ignored. */
function parseCard(text: string): z.infer<typeof proposal> | undefined {
  let fence: { marker: string; size: number; card: boolean; lines: string[] } | undefined
  for (const line of text.split(/\r?\n/u)) {
    if (fence === undefined) {
      const match = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/u.exec(line)
      if (match === null) continue
      const [, marker, language] = match
      if (marker === undefined || language === undefined) continue
      fence = { marker: marker.charAt(0), size: marker.length, card: language.trim().toLowerCase() === 'action-card', lines: [] }
    } else if (new RegExp(`^ {0,3}${fence.marker}{${fence.size},}[ \t]*$`, 'u').test(line)) {
      if (fence.card) {
        let parsed: unknown
        try { parsed = JSON.parse(fence.lines.join('\n')) } catch (_malformed) { parsed = undefined }
        const result = proposal.safeParse(parsed)
        if (result.success) return result.data
      }
      fence = undefined
    } else fence.lines.push(line)
  }
  return undefined
}

/** Own-suffix root proposals and validated whole receipts. */
export const actionCardProjection = {
  key: 'actionCards', stateVersion: 1, stateSchema,
  init: (header, ownFrom) => ({ offers: header.origin !== 'subagent', ownFrom, admittedTurn: null, view: { proposals: {}, decisions: {} } }),
  apply: (state, event) => {
    if (event.seq < state.ownFrom) return state
    if (event.type === 'assistant/message') {
      if (!state.offers || event.data.interrupted === true || state.admittedTurn === event.data.turn) return state
      for (const block of event.data.message.content) {
        if (block.type !== 'text') continue
        const fields = parseCard(block.text)
        if (fields === undefined) continue
        const cardId = brandString<ActionCardId>(event.data.message.id)
        return { ...state, admittedTurn: event.data.turn, view: { ...state.view, proposals: { ...state.view.proposals,
          [cardId]: { cardId, turn: event.data.turn, ...fields } } } }
      }
    }
    if (event.type === 'action-cards/decision') {
      const parsed = decision.safeParse(event.data)
      if (!parsed.success) return state
      return { ...state, view: { ...state.view, decisions: { ...state.view.decisions, [parsed.data.cardId]: parsed.data } } }
    }
    return state // Other independently owned Session events do not affect cards.
  },
  wire: { viewSchema: view, view: state => state.view },
} satisfies ProjectionDefinition<'actionCards'>
