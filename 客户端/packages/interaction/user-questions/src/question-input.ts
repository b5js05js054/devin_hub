/** Resolve model question IDs identically for execution, Session replay and transcript display. */

type BatchResult<T> = { questions: (T & { id: string })[] } | { error: string }

/**
 * Select one input form and assign the first available qN to each unnamed question in order.
 * @param batch - Questions from the questions array.
 * @param single - One question supplied at the tool's top level.
 * @returns Questions with stable IDs, or the reason the input is ambiguous or incomplete.
 */
export function resolveQuestionBatch<T extends { readonly id?: string }>(
  batch: readonly T[] | undefined,
  single: T | undefined,
): BatchResult<T> {
  if (batch !== undefined && single !== undefined) return { error: 'Supply either questions or a single top-level question.' }
  const items = batch ?? (single === undefined ? undefined : [single])
  if (items === undefined) return { error: 'Supply questions or a single top-level question.' }
  const reserved = new Set<string>()
  for (const { id } of items) {
    if (id === undefined) continue
    if (reserved.has(id)) return { error: `question id ${JSON.stringify(id)} must be unique within this call` }
    reserved.add(id)
  }
  let next = 1
  const questions = items.map(item => {
    let id = item.id
    if (id === undefined) {
      do { id = `q${next++}` } while (reserved.has(id))
    }
    return { ...item, id }
  })
  return { questions }
}

type RecordedQuestion = Record<string, unknown> & { question: string; id?: string }

function isQuestion(value: unknown): value is RecordedQuestion {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && 'question' in value && typeof value.question === 'string'
    && (!('id' in value) || typeof value.id === 'string')
}

/**
 * Read the input forms from a logged JSON value while retaining the fields used by its consumer.
 * @param input - Parsed tool arguments from a Session event.
 * @returns Identified nonempty questions, or null for an unreadable batch.
 */
export function recordedQuestionBatch(input: unknown): (RecordedQuestion & { id: string })[] | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null
  const batch = 'questions' in input ? input.questions : undefined
  if (batch !== undefined && (!Array.isArray(batch) || !batch.every(isQuestion))) return null
  const single = 'question' in input ? input : undefined
  if (single !== undefined && !isQuestion(single)) return null
  const result = resolveQuestionBatch<RecordedQuestion>(batch, single)
  return 'questions' in result && result.questions.length > 0 ? result.questions : null
}
