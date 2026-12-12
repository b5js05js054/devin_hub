/** Admit only a built, newly named bundle whose patch inserts its own rows; never execute generated code. */
import { lstat, readdir, readFile, readlink, realpath } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import { parseDocument } from 'yaml'
import { resolve as resolvePackageEntry } from 'resolve.exports'

/**
 * Validate Creator output before any profile installation.
 * @param root - Host-reserved isolated output directory.
 * @param expectedName - Host-reserved package name.
 * @returns after identity, insert-only patch, built exports and portable links are accepted.
 * @throws when output is missing, malformed, edits existing rows, or escapes the reserved directory.
 */
export async function validateGeneratedBundle(root: string, expectedName: string): Promise<void> {
  const manifest = z.looseObject({
    name: z.literal(expectedName), version: z.string().min(1),
    main: z.string().optional(), exports: z.unknown().optional(),
    dsh: z.object({ bundle: z.object({ patch: z.literal('./cordis.patch.yml') }), client: z.looseObject({}).optional() }),
  }).parse(JSON.parse(await readFile(await containedFile(root, 'package.json'), 'utf8')))
  const document = parseDocument(await readFile(await containedFile(root, manifest.dsh.bundle.patch), 'utf8'),
    { schema: 'core', customTags: [] })
  if (document.errors.length !== 0 || document.warnings.length !== 0) {
    throw new Error('Generated patches must use plain YAML without custom tags or includes')
  }
  const patch = z.array(z.object({
    insert: z.array(z.looseObject({ id: z.string().min(1), name: z.string().min(1), group: z.literal(false).optional() })).min(1),
  }).strict()).min(1).parse(document.toJS({ maxAliasCount: 0 }))
  const ids = new Set<string>()
  for (const operation of patch) for (const row of operation.insert) {
    if (!row.id.startsWith(expectedName + ':') || ids.has(row.id)
      || row.name !== expectedName && !row.name.startsWith(expectedName + '/')) {
      throw new Error('Generated bundles must insert uniquely named rows from their own package')
    }
    ids.add(row.id)
    const target = manifest.exports === undefined
      ? row.name === expectedName ? manifest.main ?? './index.js' : './' + row.name.slice(expectedName.length + 1)
      : exportedEntry(manifest, row.name)
    await builtEntry(root, target)
  }
  if (manifest.dsh.client !== undefined) await builtEntry(root, exportedEntry(manifest, expectedName + '/client'))
  await validateLinks(await realpath(root), root)
}

/** Resolve the same package export a runtime import will select. */
function exportedEntry(manifest: { readonly name: string; readonly exports?: unknown }, specifier: string): string | undefined {
  try { return resolvePackageEntry(manifest, specifier)?.[0] }
  catch (_missingExport) { return undefined /* No matching subpath or import condition is a missing entry. */ }
}

/** Require existing JavaScript rather than TypeScript, source-only exports, or directory entries. */
async function builtEntry(root: string, target: string | undefined): Promise<void> {
  if (target === undefined || !['.js', '.mjs', '.cjs'].includes(extname(target))) {
    throw new Error('Build and export every runtime entry before installation')
  }
  if (!(await lstat(await containedFile(root, target))).isFile()) {
    throw new Error('Runtime exports must name built files')
  }
}

/** Relative links must remain valid when the generated directory is copied into profile storage. */
async function validateLinks(root: string, directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isSymbolicLink()) {
      const link = await readlink(path)
      if (isAbsolute(link)) throw new Error('Generated bundle links must be relative')
      await containedFile(root, resolve(dirname(path), link))
    } else if (entry.isDirectory()) await validateLinks(root, path)
  }
}

/** Resolve files and links without allowing any target outside the output directory. */
async function containedFile(directory: string, file: string): Promise<string> {
  const root = await realpath(directory)
  const path = await realpath(resolve(directory, file))
  const inside = relative(root, path)
  if (inside === '' || inside === '..' || inside.startsWith('../') || inside.startsWith('..\\') || isAbsolute(inside)) {
    throw new Error('Generated bundle files must remain inside their reserved directory')
  }
  return path
}
