/** Optional messages between ordinary Sessions. @module @deepseek-ai/dsh-tool-session-control */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage, HarnessError } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-workspace'
/** Cordis plugin identity. */
export const name = 'tool-session-control'
/** Required tool and ordinary-Session routing services. */
export const inject = ['tools', 'sessionController', 'workspaceRegistry']
/** Rejections before ordinary-Session inbox acceptance. */
export type SessionMessageErrorCode = 'TOOL_CONTEXT_UNAVAILABLE' | 'SESSION_MESSAGE_SELF' | 'SESSION_MESSAGE_ARCHIVED' | 'SESSION_MESSAGE_SUBAGENT_OWNED'

/** Delivery was rejected before the target inbox accepted it; no retry is performed. */
export class SessionMessageError extends HarnessError {
  /**
   * @param message - actionable rejection.
   * @param code - stable failure identity.
   * @param options - original cause.
   */
  constructor(message: string, code: SessionMessageErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'SessionMessageError'
  }
}

/** Cancellation stops this waiter, not the controller-owned restoration. */
async function untilAborted<Value>(operation: Promise<Value>, signal: AbortSignal): Promise<Value> {
  signal.throwIfAborted()
  const aborted = Promise.withResolvers<never>()
  const onAbort = (): void => { aborted.reject(signal.reason) }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    return await Promise.race([operation, aborted.promise])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

/**
 * Register the optional Session messaging tool.
 * @param ctx - owning context with ordinary-Session routing and tool registration.
 */
export function apply(ctx: Context): void {
  const assertUnarchived = (id: SessionId): void => {
    if (ctx.workspaceRegistry.archivedSessionIds.includes(id)) {
      throw new SessionMessageError(`session "${id}" is archived; unarchive it before sending a message`, 'SESSION_MESSAGE_ARCHIVED')
    }
  }
  ctx.tools.register(defineTool({
    name: 'session_send_message',
    description: 'Send a message to an independent session. Use this tool only when the user explicitly asks you to send a message to another session.',
    parameters: {
      session_id: { type: 'string', required: true, description: 'The target session ID.' },
      message: { type: 'string', required: true, description: 'Nonblank message to deliver.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { message_id: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: args => ({ card: 'generic', kind: 'other', title: 'Send message', rawInput: args.session_id,
      content: [{ type: 'text', text: args.message }] }),
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new SessionMessageError('session_send_message requires a calling agent', 'TOOL_CONTEXT_UNAVAILABLE')
      if (args.message.trim().length === 0) throw new ToolArgsError(['message must contain non-whitespace text'])
      const id = brandString<SessionId>(args.session_id)
      if (id === caller.id) throw new SessionMessageError('session_send_message requires another session', 'SESSION_MESSAGE_SELF')
      assertUnarchived(id)
      exec.signal.throwIfAborted()
      const found = await untilAborted(ctx.sessionController.resolveAgent(id), exec.signal)
      if ('error' in found) {
        if (found.error.code !== 'session/agent-busy') throw found.error
        throw new SessionMessageError(`session "${id}" is not available to session_send_message`, 'SESSION_MESSAGE_SUBAGENT_OWNED', { cause: found.error })
      }
      exec.signal.throwIfAborted()
      assertUnarchived(id)
      const message = createUserMessage({
        content: [{ type: 'text', text: `Session ${caller.id} sent a message: ` }, { type: 'text', text: args.message }],
        source: { kind: 'agent-message', form: 'relay', senderSessionId: caller.id },
      })
      found.agent.steer(message)
      return { message_id: message.id }
    },
  }))
}
