/** Provider refusal of a native compaction request, including SDK-flattened HTTP bodies. */

import { COMPACTION_REFUSED_CODE, LlmError } from '@deepseek-ai/dsh-llm'

function hasRefusalCode(value: unknown): boolean {
  return typeof value === 'object' && value !== null
    && 'code' in value && value.code === COMPACTION_REFUSED_CODE
}

/**
 * Identify an explicit ownership code in provider facts or an SDK's serialized error body.
 * @param error - summary failure, or the cause preserved by a manual compaction backend.
 * @returns whether the route explicitly refused native compaction.
 */
export function isCompactionRefused(error: unknown): boolean {
  if (error instanceof LlmError) error = error.failure
  let message: unknown = error
  if (typeof error === 'object' && error !== null) {
    if (('name' in error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
      || ('code' in error && (error.code === 'ABORTED' || error.code === 'TIMEOUT'))
      || ('status' in error && error.status !== undefined && error.status !== 422)) return false
    if (hasRefusalCode(error) || ('error' in error && hasRefusalCode(error.error))) return true
    message = 'message' in error ? error.message : undefined
  }
  if (typeof message !== 'string') return false
  // pi-ai can retain only the SDK message, e.g. 422: {"code":"..."}.
  const body = message.trim().replace(/^422\b\s*:?/u, '').trimStart()
  if (!body.startsWith('{')) return false
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch (_invalidJson) {
    return false
  }
  return hasRefusalCode(parsed) || (typeof parsed === 'object' && parsed !== null
    && 'error' in parsed && hasRefusalCode(parsed.error))
}
