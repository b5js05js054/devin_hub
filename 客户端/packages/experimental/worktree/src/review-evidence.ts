/** Checkout-local paths attested by successful file tools in this child's own log. */
import { isAbsolute, relative, sep } from 'node:path'
import type {} from '@deepseek-ai/dsh-jobs'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools/types'
import { z } from 'zod'

/** Bound the number of file previews and pending calls retained by a review. */
export const REVIEW_ITEMS = 32

const runSchema = z.object({
  jobId: z.string(), command: z.string(), seq: z.number().int(),
  status: z.enum(['passed', 'failed', 'cancelled', 'unconfirmed']), exitCode: z.number().int().optional(),
})

/** Job settlements describe the test command's exit, independent of the child stop reason. */
export type TestRun = z.infer<typeof runSchema>

/** Only simple test invocations with checkout-relative arguments enter an artifact. */
function testCommand(label: string): string | undefined {
  if (label.length > 512 || !/^[A-Za-z0-9_./@= -]+$/u.test(label)) return
  const words = label.trim().split(/ +/u)
  let head = 0
  if (words[0] === 'node' && words[1] === '--test') head = 2
  else if (words[0] === 'node' && words[1]?.replace(/^\.\//u, '') === 'node_modules/vitest/vitest.mjs' && words[2] === 'run') head = 3
  else if (words[0] === 'vitest' && words[1] === 'run') head = 2
  else if ((words[0] === 'npm' || words[0] === 'pnpm' || words[0] === 'yarn') && words[1] === 'test') head = 2
  else if (words[0] === 'pytest') head = 1
  else return
  const args = words.slice(head)
  const flags = ['--', '-q', '-v', '--run', '--coverage', '--experimental-test-isolation=none', '--test-isolation=none', '--test-reporter=tap']
  if (!args.every(word => flags.includes(word)
    || (!word.startsWith('-') && !word.startsWith('/') && !word.includes('=') && !word.split('/').includes('..') && /(?:^|[./_-])(?:tests?|spec)(?:[./_-]|$)/iu.test(word)))) return
  return words.join(' ')
}

/** Host-only evidence keeps recognized command labels and excludes output streams. */
export const evidenceSchema = z.object({
  pendingWrites: z.array(z.object({ id: z.string(), turn: z.number(), step: z.number() })),
  writes: z.array(z.string()),
  tests: z.array(runSchema),
  omittedTests: z.number().int().nonnegative(),
})

/** Only relative paths below the allocated checkout may select work for publication. */
function writtenPath(root: string, value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('path' in value) || typeof value.path !== 'string' || !isAbsolute(value.path)) return
  const path = relative(root, value.path).split(sep).join('/')
  if (!path || isAbsolute(path) || path.split('/').some(part => part === '..' || part.toLowerCase() === '.git')) return
  return path
}

/**
 * Track bounded successful native and nested writes under the recorded checkout.
 * @param state - accumulated evidence for this child.
 * @param event - committed event after the inherited prefix.
 * @param root - verified checkout allocation path.
 * @param owner - child identity used to reject copied job events.
 * @returns successful write paths and recognized shell-job outcomes.
 */
export function foldEvidence(state: z.infer<typeof evidenceSchema>, event: SessionEvent, root: string, owner: string): typeof state {
  if (event.type === 'job/registered' || event.type === 'job/settled') {
    const { kind, jobId, owner: jobOwner, label, toolCall } = event.data
    if (jobOwner !== owner || !toolCall || (kind !== 'bash' && kind !== 'pwsh')) return state
    const command = testCommand(label)
    if (command === undefined) return state
    const index = state.tests.findIndex(run => run.jobId === jobId)
    if (index < 0 && state.tests.length >= REVIEW_ITEMS) {
      return event.type === 'job/registered' ? { ...state, omittedTests: state.omittedTests + 1 } : state
    }
    const run: TestRun = { jobId, command, seq: event.seq, status: 'unconfirmed' }
    if (event.type === 'job/settled') {
      const { status, producerReported, detail } = event.data
      if (status === 'killed') run.status = 'cancelled'
      else if (status === 'completed' && producerReported) {
        const exit = /^exit code: (-?\d+)$/u.exec(detail ?? '')
        if (exit) { run.exitCode = Number(exit[1]); run.status = run.exitCode === 0 ? 'passed' : 'failed' }
      }
    }
    const tests = [...state.tests]
    tests[index < 0 ? tests.length : index] = run
    return { ...state, tests }
  }
  const isWrite = (name: string) => name === 'write' || name === 'edit'
  const add = (meta: unknown, current = state) => {
    const path = writtenPath(root, meta)
    return path !== undefined && current.writes.length < REVIEW_ITEMS && !current.writes.includes(path)
      ? { ...current, writes: [...current.writes, path] } : current
  }
  if (event.type === 'tool/ptc-dispatch' && isWrite(event.data.name) && !event.data.isError) return add(event.data.meta)
  if (event.type === 'tool/call' && isWrite(event.data.name) && state.pendingWrites.length < REVIEW_ITEMS) {
    const { callId: id, turn, step } = event.data
    return { ...state, pendingWrites: [...state.pendingWrites, { id, turn, step }] }
  }
  if (event.type === 'tool/result') {
    const { message, turn, step, meta } = event.data
    const pending = state.pendingWrites.find(call => call.id === message.toolCallId && call.turn === turn && call.step === step)
    if (pending === undefined) return state
    const next = { ...state, pendingWrites: state.pendingWrites.filter(call => call !== pending) }
    return message.isError ? next : add(meta, next)
  }
  return state
}
