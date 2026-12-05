/** Field admission for manual writes and durable reads. */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

const credentialLabel = /(?:api[\s_-]*key|access[\s_-]*token|refresh[\s_-]*token|session[\s_-]*(?:id|token)|authorization|cookie|(?:client[\s_-]*)?secret|token|password|passwd|pwd|密钥|密码|口令|令牌)["'\s]*[:=：]/iu
const credentialValue = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:bearer|basic)\s+\S+|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{10,}|\bAKIA[A-Z\d]{16}\b|\beyJ[\w-]+\.[\w-]+\.[\w-]+/iu
const contactOrUserinfo = /[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[\p{L}]{2,}|:\/\/[^\s/?#]+@/u

/**
 * Admit bounded plain text without echoing the offending value in a failure.
 * @param field - edited field to identify in local feedback.
 * @param input - manually entered note or citation.
 * @returns the trimmed value suitable for local storage.
 */
export function checkedField(field: 'text' | 'source', input: string): string {
  const value = input.trim()
  if (!value || value.length > (field === 'text' ? 4000 : 500)) {
    throw new RemoteError('project-memory/input', 'Enter a note and a concise source.', { field })
  }
  const normalized = value.normalize('NFKC')
  if ([credentialLabel, credentialValue, contactOrUserinfo].some(pattern => pattern.test(normalized))) {
    throw new RemoteError('project-memory/sensitive', 'Remove sensitive information from the indicated field.', { field })
  }
  return value
}
