/** Index UTF-16 ranges on the original text, including CRLF and lone CR terminators. */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { IdeLanguagePosition } from '../types.ts'

/** Refuse stale or ambiguous text without returning any subset of its edit. */
export function conflict(path: string): never {
  throw new RemoteError('ide-language/conflict', 'The document changed or the edit range no longer matches it.', { path })
}

/** Build a reusable index for the document's UTF-16 positions.
 * @param path - file named when rejecting a position.
 * @param text - exact preimage, preserving its line terminators.
 * @returns a checked UTF-16 offset lookup.
 */
export function offsets(path: string, text: string): (position: IdeLanguagePosition) => number {
  const starts = [0]
  const ends: number[] = []
  for (const match of text.matchAll(/\r\n|[\r\n]/gu)) {
    ends.push(match.index)
    starts.push(match.index + match[0].length)
  }
  ends.push(text.length)
  return ({ line, character }) => {
    const start = starts[line], end = ends[line]
    if (!Number.isSafeInteger(line) || start === undefined || end === undefined || !Number.isSafeInteger(character) || character < 0 || character > end - start) return conflict(path)
    const at = start + character
    const previous = text.charCodeAt(at - 1), next = text.charCodeAt(at)
    if (previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) return conflict(path)
    return at
  }
}
