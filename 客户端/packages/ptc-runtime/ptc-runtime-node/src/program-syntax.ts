/** Host-side report for a program rejected while erasing its TypeScript types. */

function looksLikeNestedTemplateWrite(program: string): boolean {
  if (!/\b(?:tools\s*\.\s*write|writeFile(?:Sync)?)\s*\(/.test(program)) return false
  // The next raw backtick follows a script expression inside literal HTML. A template
  // inside an outer ${...} interpolation can be valid.
  const htmlTemplates = /[=:,]\s*(?:String\.raw\s*)?`\s*(<[^`]*)`([^`]+)`/g
  for (const [, html, inner] of program.matchAll(htmlTemplates)) {
    if (!html || !inner || html.includes('${')) continue
    const expectsValue = /(?:=>|[=:(,]|\breturn)\s*$/.test(html)
    const containsTemplateText = inner.includes('${') || /^\s*[<{]/.test(inner)
    if (expectsValue && containsTemplateText) return true
  }
  return false
}

/**
 * Render a type-erasure failure without exposing the parser's source frame.
 * @param error - the value thrown by `stripTypeScriptTypes`.
 * @param program - the original program body, without any parser wrapper.
 * @returns the failure message for an `exception` result, with quoting guidance for a likely nested template write.
 */
export function programSyntaxMessage(error: unknown, program: string): string {
  const detail = error instanceof Error ? error.message : String(error)
  const message = `SyntaxError: ${detail} (the program was not executed)`
  if (detail === 'Expression expected' && looksLikeNestedTemplateWrite(program)) {
    return message + '. A backtick in the file body may have closed the outer template literal. Pass the body to the write call as a double-quoted JSON string literal, escaping quotes, backslashes and newlines.'
  }
  return message
}
