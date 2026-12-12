/** Plain Markdown encoding shared by quote persistence and submission. */

/**
 * Encode a literal excerpt as consecutive Markdown blockquote lines.
 * @param text - original selected text.
 * @returns normalized text with exactly one quote prefix per line.
 */
export function formatQuoteText(text: string): string {
  return text.replace(/\r\n?/gu, '\n').split('\n').map(line => `> ${line}`).join('\n')
}
