/** Bounded, read-only local plugin descriptions selected by display language. */
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join, relative, posix, isAbsolute } from 'node:path'

/** A detail source exists but cannot safely provide its declared document. */
export class DetailFailure extends Error {
  /** @param reason - actionable read failure. @param message - source diagnostic. @param options - underlying error. */
  constructor(readonly reason: 'invalid' | 'too-large' | 'denied', message: string, options?: ErrorOptions) {
    super(message, options); this.name = 'DetailFailure'
  }
}

/** Selected package document; paths are relative to the package directory. */
export interface PackageDocument {
  readonly origin: 'locale' | 'readme'
  readonly path: string
  readonly markdown: string
}

/** @param language - BCP 47 display language. @returns specific language, its prefixes, then English. */
export function languageChain(language: string): string[] {
  const id = language.toLowerCase()
  if (!/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/u.test(id)) throw new DetailFailure('invalid', 'Invalid display language')
  const parts = id.split('-')
  return [...new Set([...parts.map((_part, index) => parts.slice(0, parts.length - index).join('-')), 'en'])]
}

/** @param value - file-authored meta.detail. @returns a contained Markdown path or undefined when absent. */
function detailPath(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !/\.(?:md|markdown)$/iu.test(value) || /[\\\0:]/u.test(value)
    || value.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw new DetailFailure('invalid', 'meta.detail must name a Markdown file inside the package')
  }
  return value
}

/** Read one regular file without allowing a symlink to leave the package. */
async function localRead(root: string, path: string, maxBytes: number, signal: AbortSignal): Promise<Uint8Array | undefined> {
  signal.throwIfAborted()
  let file: string
  try {
    const base = await realpath(root)
    file = await realpath(join(base, ...path.split('/')))
    const inside = relative(base, file)
    if (inside === '' || inside === '..' || inside.startsWith('..\\') || inside.startsWith('../') || isAbsolute(inside)) return undefined
    const info = await lstat(file)
    if (!info.isFile()) return undefined
    if (info.size > maxBytes) throw new DetailFailure('too-large', `${path} exceeds ${maxBytes} bytes`)
  } catch (error) {
    if (error instanceof DetailFailure) throw error
    if (typeof error === 'object' && error !== null && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return undefined
    throw new DetailFailure('denied', `Cannot read ${path}`, { cause: error })
  }
  const bytes = await readFile(file, { signal })
  if (bytes.byteLength > maxBytes) throw new DetailFailure('too-large', `${path} exceeds ${maxBytes} bytes`)
  return bytes
}

/** @param bytes - UTF-8 document. @returns text without BOM or leading YAML metadata. */
export function markdownOf(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes).replace(/^\uFEFF/u, '').replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/u, '')
}

/**
 * Read an image relative to a selected document; absolute URLs and paths outside the package are refused.
 * @param root - package directory.
 * @param document - selected package-relative document path.
 * @param destination - authored relative image destination.
 * @param maxBytes - accepted byte limit.
 * @param signal - cancellation of the read.
 * @returns bytes and media type, or undefined for a missing/unsupported/escaping path.
 */
export async function readLocalImage(
  root: string, document: string, destination: string, maxBytes: number, signal: AbortSignal,
): Promise<{ bytes: Uint8Array; mediaType: string } | undefined> {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/iu.test(destination)) return undefined
  let decoded: string
  try { decoded = decodeURIComponent(destination.replace(/[?#].*$/su, '')) }
  catch (_malformed) { return undefined /* Malformed URL encoding names no file. */ }
  if (/[\\\0:]/u.test(decoded)) return undefined
  const path = posix.normalize(decoded.startsWith('/') ? decoded.slice(1) : posix.join(posix.dirname(document), decoded))
  if (path === '..' || path.startsWith('../') || posix.isAbsolute(path)) return undefined
  const mediaType = new Map([['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
    ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.avif', 'image/avif'], ['.svg', 'image/svg+xml']]).get(posix.extname(path).toLowerCase())
  if (mediaType === undefined) return undefined
  const bytes = await localRead(root, path, maxBytes, signal)
  return bytes === undefined ? undefined : { bytes, mediaType }
}

/**
 * Read the first meta.detail along the language chain, otherwise a case-insensitive README.
 * @param root - local package directory.
 * @param language - display language.
 * @param maxBytes - maximum locale/document UTF-8 bytes.
 * @param signal - cancellation; no result is published after cancellation.
 * @returns selected document, or undefined when no description exists.
 */
export async function readLocalDocument(
  root: string, language: string, maxBytes: number, signal: AbortSignal,
): Promise<PackageDocument | undefined> {
  for (const locale of languageChain(language)) {
    const bytes = await localRead(root, `locale/${locale}.json`, maxBytes, signal)
    if (bytes === undefined) continue
    let data: unknown
    try { data = JSON.parse(new TextDecoder().decode(bytes)) }
    catch (error) { throw new DetailFailure('invalid', `Invalid locale/${locale}.json`, { cause: error }) }
    const meta = typeof data === 'object' && data !== null && 'meta' in data ? data.meta : undefined
    const path = detailPath(typeof meta === 'object' && meta !== null && 'detail' in meta ? meta.detail : undefined)
    if (path === undefined) continue
    const document = await localRead(root, path, maxBytes, signal)
    if (document === undefined) throw new DetailFailure('invalid', `${path}, named by meta.detail, does not exist`)
    return { origin: 'locale', path, markdown: markdownOf(document) }
  }
  const names = await readdir(root)
  const name = names.filter(name => /^readme(?:\.md|\.markdown)?$/iu.test(name))
    .sort((a, b) => (a === 'README.md' ? -1 : b === 'README.md' ? 1 : a.localeCompare(b)))[0]
  if (name === undefined) return undefined
  const bytes = await localRead(root, name, maxBytes, signal)
  return bytes === undefined ? undefined : { origin: 'readme', path: name, markdown: markdownOf(bytes) }
}
