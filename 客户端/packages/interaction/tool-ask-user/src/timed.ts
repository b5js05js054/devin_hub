/**
 * Opt-in timed `ask_user_question` tool definition.
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError, type ToolExecution } from '@deepseek-ai/dsh-tools'
import { TIMED_WAIT_PARAMETER } from '@deepseek-ai/dsh-user-questions'
import { resolveQuestionBatch } from '@deepseek-ai/dsh-user-questions/question-input'
import type {
  AskUserQuestionAnswer, AskUserQuestionRequestEvent,
} from '@deepseek-ai/dsh-user-questions/types'

function validateTimeout(timeout: number): number {
  if (timeout !== -1 && (!Number.isInteger(timeout) || timeout < 1 || timeout > 2_147_483)) {
    throw new Error('timeout must be -1 or a positive integer up to 2147483 seconds')
  }
  return timeout
}

const questionFields = {
  id: { type: 'string', description: 'Optional ID echoed in the answer. Omit it to use an available qN ID.' },
  question: { type: 'string', description: 'The specific question to ask the user.' },
  header: {
    type: 'string',
    description: 'Optional short heading for the question, such as "Confirm" or "Choose Mode".',
  },
  options: {
    type: 'array',
    description: 'Optional choices to show the user. If you recommend one, put it first and append "(Recommended)" to that label.',
    items: {
      type: 'object',
      additionalProperties: true,
      properties: {
        label: { type: 'string', required: true, description: 'Short user-facing option label.' },
        description: { type: 'string', description: 'One sentence explaining the tradeoff or impact.' },
      },
    },
  },
  multi_select: {
    type: 'boolean',
    description: 'Whether the user may select more than one option. Defaults to false.',
  },
} as const

/** Parameters shared by the blocking and timed tools. Supply a batch or one top-level question. */
export const questionParameters = {
  questions: {
    type: 'array',
    description: 'Questions to ask the user before continuing. For a single question you can instead use the top-level question and its fields.',
    items: {
      type: 'object',
      additionalProperties: true,
      properties: { ...questionFields, question: { ...questionFields.question, required: true } },
    },
  },
  ...questionFields,
} as const

const description = 'Ask brief, direct, self-contained questions about missing information, preferences, or decisions. '
  + 'Use user-facing terms; assume no knowledge of background work or internal names. '
  + 'A submitted skipped question is an answer item with empty selected and no custom; '
  + 'pending instead means no answer batch arrived before the timeout and the user can still answer.'

/**
 * Instruction the pending result carries in its `message` field. It is a field
 * of the result value rather than prose beside it because the recorded result
 * text is read back as one JSON object: the `userQuestions` projection decides
 * from it that the call stays answerable, and the Client question row decides
 * from it that the recorded result is the timeout, not an answer batch.
 */
const pendingNotice = 'No answer batch arrived before the timeout. This is pending, not a skipped answer. '
  + 'Continue useful independent work. The user can still answer; their reply will be a user message '
  + 'identified as answer_to_pending_question with this callId and the original questions. '
  + 'Do not treat this as permission.'

interface ToolQuestion {
  readonly id?: string
  readonly question: string
  readonly header?: string
  readonly options?: { readonly label: string; readonly description?: string }[]
  readonly multi_select?: boolean
  readonly multiSelect?: unknown
}

interface ToolAnswerResult {
  readonly answers: {
    readonly id: string
    readonly selected: string[]
    readonly custom?: string
  }[]
}

/**
 * Translate the model schema into the service request without changing ownership.
 * @param args - A question list or the fields of a single question.
 * @param exec - Execution context that owns the agent and cancellation signal.
 * @returns The corresponding user-question service request.
 * @throws {ToolArgsError} If neither or both input forms are present, IDs repeat, or the selection flag is invalid.
 */
export function questionRequest(
  args: Partial<ToolQuestion> & { readonly questions?: readonly ToolQuestion[] },
  exec: Pick<ToolExecution, 'agent' | 'signal'>,
): AskUserQuestionRequestEvent {
  const batch = resolveQuestionBatch<ToolQuestion>(args.questions,
    args.question === undefined ? undefined : { ...args, question: args.question })
  if ('error' in batch) throw new ToolArgsError([batch.error])
  return {
    questions: batch.questions.map((question, index) => {
      const multiSelect = question.multi_select ?? question.multiSelect
      if (multiSelect !== undefined && typeof multiSelect !== 'boolean') {
        throw new ToolArgsError([`questions[${String(index)}].multiSelect must be a boolean. Use multi_select: true or false.`])
      }
      return {
        id: question.id,
        question: question.question,
        ...question.header !== undefined ? { header: question.header } : {},
        ...question.options !== undefined ? { options: question.options.map(option => ({ ...option })) } : {},
        ...multiSelect !== undefined ? { multiSelect } : {},
      }
    }),
    ...exec.agent !== undefined ? { agent: exec.agent } : {},
    signal: exec.signal,
  }
}

/**
 * Copy service-owned answer arrays into the model-facing result.
 * @param result - Answer returned by the user-question service.
 * @returns A detached model-facing answer payload.
 */
function answerResult(result: AskUserQuestionAnswer): ToolAnswerResult {
  return {
    answers: result.answers.map(answer => ({
      id: answer.id,
      selected: [...answer.selected],
      ...answer.custom !== undefined ? { custom: answer.custom } : {},
    })),
  }
}

/**
 * Register the opt-in timed tool definition.
 * @param ctx - Agent-scoped context receiving the tool.
 * @param timeout - Default foreground wait in seconds.
 */
export function registerTimedAskUser(ctx: Context, timeout = 120): void {
  const defaultTimeout = validateTimeout(timeout)
  ctx.tools.register(defineTool({
    name: 'ask_user_question',
    description,
    parameters: {
      ...questionParameters,
      // The `userQuestions` projection reads this parameter's presence out of
      // the logged request header to tell a timed call from a legacy one.
      [TIMED_WAIT_PARAMETER]: {
        type: 'integer',
        description: `Wait seconds for the entire batch (default ${defaultTimeout}); omit unless the user specifies a duration. Use -1 only when an answer is required before proceeding.`,
      },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object', additionalProperties: false,
            properties: {
              pending: {
                type: 'boolean', enum: [true], required: true,
                description: 'True when the foreground wait expired before the user submitted an answer batch. The questions remain answerable; this is not a skipped answer.',
              },
              callId: { type: 'string', required: true, description: 'Tool call whose unanswered questions remain pending.' },
              message: {
                type: 'string', required: true,
                description: 'How to continue while the questions stay answerable.',
              },
            },
          },
          {
            type: 'object', additionalProperties: false,
            properties: {
              answers: {
                type: 'array', required: true,
                description: 'Submitted answer batch with one item per question. A skipped question has empty selected and no custom; unlike pending, the user has completed the batch.',
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    id: { type: 'string', required: true, description: 'Stable question id echoed from the request.' },
                    selected: {
                      type: 'array', required: true, items: { type: 'string' },
                      description: 'Selected option labels. Empty with no custom means the user explicitly skipped this question.',
                    },
                    custom: { type: 'string', description: 'Optional free-form answer; omitted for a skipped question.' },
                  },
                },
              },
            },
          },
        ],
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const timeout = validateTimeout(args.timeout ?? defaultTimeout)
      const request = questionRequest(args, exec)
      if (timeout !== -1) {
        if (exec.agent === undefined) throw new Error('timed questions require a live agent')
        const result = await ctx.userQuestions.askTimed({ ...request, agent: exec.agent }, exec.callId, timeout * 1000)
        return 'pending' in result ? { ...result, message: pendingNotice } : answerResult(result)
      }
      // `wait` without `timed`: this tool's indefinite form still keys the
      // Client card by call id, so the UI can reopen a closed panel from the
      // tool call. The legacy tool keeps its unkeyed request.
      const result = await ctx.userQuestions.ask({ ...request, wait: { callId: exec.callId } })
      return answerResult(result)
    },
  }))
}
