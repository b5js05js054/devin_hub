/** Turn-aligned cuts shared by visible Session windows and locally buffered page reads. */

/**
 * Locate the last complete page under the caller's existing message and Turn minima.
 * @param entries - ordered event window.
 * @param rule - minimum messages and Turn starts per page.
 * @returns first entry index, or zero when the entire window is one page.
 */
export function tailWindowStart(
  entries: readonly { readonly event: { readonly type: string } }[],
  rule: { readonly minMessages: number; readonly minTurns: number },
): number {
  let messages = 0
  let turns = 0
  for (let index = entries.length - 1; index > 0; index--) {
    const type = (entries[index] as typeof entries[number]).event.type
    if (type === 'user/message' || type === 'assistant/message') messages++
    if (type !== 'turn/start') continue
    turns++
    if (messages >= rule.minMessages && turns >= rule.minTurns) return index
  }
  return 0
}
