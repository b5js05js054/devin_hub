/** One displayed, single-use ACP permission decision.
 * @module @deepseek-ai/dsh-subagent-acp/review-permission
 */
import { randomUUID } from 'node:crypto'
import type { RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import { z } from 'zod'

const textReview = z.strictObject({
  toolCallId: z.string().min(1), kind: z.literal('read'), title: z.string().min(1),
  rawInput: z.strictObject({ text: z.string().min(1) }),
})
const denied: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } }

/** A connection owns this mailbox. Each prompt withdraws its question when it settles. */
export class ReviewPermission {
  private pending?: {
    id: string
    toolCallId: string
    displayed: boolean
    detail: string
    finish: (approve: boolean) => void
  }

  /** Offer an unambiguous allow-once option for an explicitly described text read.
   * @param params - SDK-decoded permission request for the active ACP session.
   * @param signal - cancellation of this exact wire request.
   * @param maxBytes - maximum complete question size in UTF-8.
   * @returns the ACP outcome for this request only.
   */
  request(params: RequestPermissionRequest, signal: AbortSignal, maxBytes: number): Promise<RequestPermissionResponse> {
    if (this.pending) {
      this.withdraw()
      return Promise.resolve(denied)
    }
    if (signal.aborted || !textReview.safeParse(params.toolCall).success) return Promise.resolve(denied)
    const options = params.options.filter(option => option.kind === 'allow_once')
    const once = options[0]
    if (options.length !== 1 || !once?.optionId || params.options.some(o => o !== once && o.optionId === once.optionId)) {
      return Promise.resolve(denied)
    }
    const id = randomUUID()
    // Escape controls that can reorder text or hide the next part of a displayed request.
    const fields = JSON.stringify(params.toolCall).replace(/[\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu,
      char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
    const detail = 'Approval ' + id + '\n' + fields + '\nUse allow ' + id + ' or reject ' + id + '.'
    if (Buffer.byteLength(detail) > maxBytes) return Promise.resolve(denied)
    return new Promise((resolve) => {
      const abort = (): void => { finish(false) }
      const finish = (approve: boolean): void => {
        signal.removeEventListener('abort', abort)
        delete this.pending
        resolve(approve && !signal.aborted ? { outcome: { outcome: 'selected', optionId: once.optionId } } : denied)
      }
      this.pending = { id, toolCallId: params.toolCall.toolCallId, detail, displayed: false, finish }
      signal.addEventListener('abort', abort, { once: true })
    })
  }

  /** @returns the complete pending request shown to its parent user. */
  display(): string | undefined {
    if (!this.pending) return undefined
    this.pending.displayed = true
    return this.pending.detail
  }

  /** Settle a previously displayed request exactly once.
   * @param id - user-supplied local approval token.
   * @param approve - true only for the affirmative human command.
   * @returns whether this token addressed a live question.
   */
  decide(id: string, approve: boolean): boolean {
    if (!this.pending?.displayed || this.pending.id !== id) return false
    this.pending.finish(approve)
    return true
  }

  /** Withdraw a question when its tool changes or its prompt or connection ends.
   * @param toolCallId - the changed call, or omit to withdraw any pending question.
   */
  withdraw(toolCallId?: string): void {
    if (toolCallId === undefined || this.pending?.toolCallId === toolCallId) this.pending?.finish(false)
  }
}
