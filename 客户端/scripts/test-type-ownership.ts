/** Positive compiler ownership for authored tests, helpers and repository configuration scripts. */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { z } from 'zod'
import { uniqueRepoFiles } from './repo-files.ts'

const pathSchema = z.string().min(1).refine(path => !isAbsolute(path) && !/^[A-Za-z]:/.test(path) && !path.includes('\\')
  && !path.split('/').some(part => part === '..' || part === '.' || part === ''), 'Expected a repository-relative slash path')
const projectSchema = z.object({
  owner: z.enum(['host', 'client']), config: pathSchema, files: z.array(pathSchema), reason: z.string().min(1),
})
const manifestSchema = z.object({
  version: z.literal(1), description: z.string().min(1),
  host: z.array(pathSchema), client: z.array(pathSchema), shared: z.array(pathSchema),
  hostLeaves: z.array(z.object({ config: pathSchema, files: z.array(pathSchema), prepareConfig: pathSchema.optional() })),
  projectRoots: z.array(projectSchema),
  compilerFixtures: z.object({ files: z.array(pathSchema), reason: z.string().min(1), configs: z.array(pathSchema).optional() }),
  pendingHostAdapter: z.array(z.object({ entry: pathSchema, reason: z.string().min(1) })),
})
type OwnershipManifest = z.infer<typeof manifestSchema>

// Discovery is independent of manifest entries and aggregate include/exclude settings.
const inventoryPatterns = [
  'packages/**/tests/**/*.ts', 'packages/**/tests/**/*.tsx',
  'packages/**/tests/**/*.mts', 'packages/**/tests/**/*.cts',
  'apps/*/tests/**/*.ts', 'apps/*/tests/**/*.tsx', 'apps/*/tests/**/*.mts', 'apps/*/tests/**/*.cts',
  'apps/desktop/scripts/**/*.ts', 'benchmarks/**/*.ts', 'benchmarks/**/*.tsx',
  'scripts/**/*.ts', 'website/**/*.ts', 'website/.vitepress/**/*.ts',
  'packages/*/*/test-support/host/**/*.ts',
  'packages/client/*/src/css-modules.d.ts', 'packages/experimental/*/src/css-modules.d.ts',
  'packages/extensions/ui-cordis/src/css-modules.d.ts',
  'packages/session-query/session-log-export/src/css-modules.d.ts',
  'packages/session/message-quotes/src/css-modules.d.ts',
  'packages/experimental/inspector/scripts/**/*.ts', 'packages/llm/llm-pi-ai/scripts/**/*.ts',
  'packages/experimental/claude-code-mods/examples/*/index.ts',
  'vitest*.ts', 'tsdown.config.ts', 'packages/client/tsdown.client.ts',
  'apps/web/product-isolation.ts', 'apps/web/katex-fonts.ts',
  'apps/web/stress-tests/reasoning-chunks.stress.ts',
  'packages/experimental/cua-macos/native/generate-protocol.ts',
  'packages/experimental/client-ui-session-auto-resume/src/index.ts',
  'apps/desktop/src/keyboard.ts', 'apps/desktop/src/keybindings.ts',
  'apps/desktop/src/browser-guests.ts', 'apps/desktop/src/agent-tab-controller.ts',
  'apps/desktop/src/ipc.ts', 'apps/desktop/src/update-overlay.ts',
]

function excluded(path: string): boolean {
  return path.split('/').some(part => ['node_modules', 'lib', 'dist', 'target'].includes(part)
    || part.startsWith('.') && part !== '.vitepress')
}
function slash(path: string): string { return path.replaceAll('\\', '/') }
function relativePath(root: string, path: string): string { return slash(relative(root, path)) }
function diagnosticText(diagnostic: ts.Diagnostic): string {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
}
function readConfig(root: string, path: string): ts.ParsedCommandLine {
  const parsed = ts.getParsedCommandLineOfConfigFile(resolve(root, path), {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic(diagnostic) { throw new Error(diagnosticText(diagnostic)) },
  })
  if (parsed === undefined) throw new Error(`Cannot read ${path}`)
  if (parsed.errors.length > 0) throw new Error(parsed.errors.map(diagnosticText).join('\n'))
  return parsed
}
function references(root: string, config: ts.ParsedCommandLine): string[] {
  return (config.projectReferences ?? []).map(reference => relativePath(root, ts.resolveProjectReferencePath(reference)))
}
function compareRoots(label: string, actual: ReadonlySet<string>, expected: ReadonlySet<string>, issues: string[]): void {
  for (const file of expected) if (!actual.has(file)) issues.push(`[roots-${label}-missing] ${file}`)
  for (const file of actual) if (!expected.has(file)) issues.push(`[roots-${label}-extra] ${file}`)
}

function sharedAugmentations(root: string, entry: string, options: ts.CompilerOptions): string[] {
  const issues: string[] = []
  const visited = new Set<string>()
  const visit = (file: string): void => {
    if (visited.has(file)) return
    visited.add(file)
    const text = readFileSync(file, 'utf8')
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const dependencies = new Set<string>()
    const addLiteral = (node: ts.Node): void => { if (ts.isStringLiteralLike(node)) dependencies.add(node.text) }
    const walk = (node: ts.Node): void => {
      if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)
        && (node.name.text === '@deepseek-ai/cordis' || node.name.text.startsWith('@deepseek-ai/cordis/'))) {
        issues.push(`[shared-augmentation] ${entry} -> ${relativePath(root, file)}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`)
      }
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) {
        addLiteral(node.moduleSpecifier)
      }
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) addLiteral(node.argument.literal)
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
        const target = node.arguments[0]
        if (target !== undefined) addLiteral(target)
      }
      ts.forEachChild(node, walk)
    }
    walk(source)
    for (const specifier of dependencies) {
      const resolved = ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule?.resolvedFileName
      if (resolved === undefined) {
        if (specifier.startsWith('.') || specifier.startsWith('@deepseek-ai/')) issues.push(`[shared-unresolved] ${entry} -> ${specifier}`)
        continue
      }
      const path = relativePath(root, resolved)
      if (path.startsWith('../') || path.split('/').includes('node_modules')) continue
      visit(resolved)
    }
  }
  visit(resolve(root, entry))
  return issues
}

/**
 * Compare an independent authored-file inventory with positive ownership and actual compiler roots.
 * No Program, emit, child process, generated declaration or filesystem mutation is performed.
 * @param root - Repository or isolated fixture root.
 * @param input - Optional parsed JSON metadata; omitted reads the repository manifest.
 * @returns Stable diagnostic records; an empty array means all ownership checks admitted the corpus.
 */
export function collectTestTypeOwnershipViolations(root: string, input?: unknown): string[] {
  const issues: string[] = []
  let manifest: OwnershipManifest
  try {
    const value: unknown = input ?? JSON.parse(readFileSync(resolve(root, 'scripts/test-type-ownership.manifest.json'), 'utf8'))
    manifest = manifestSchema.parse(value)
  } catch (error) {
    return [`[manifest] ${error instanceof Error ? error.message : String(error)}`]
  }
  let inventory: string[]
  try {
    inventory = uniqueRepoFiles(root, inventoryPatterns, excluded, excluded)
      .map(file => relativePath(root, file.abs)).sort()
  } catch (error) {
    return [`[inventory] ${error instanceof Error ? error.message : String(error)}`]
  }
  if (inventory.length === 0) issues.push('[empty-inventory] No authored tests, helpers or configurations discovered')
  if (!inventory.some(file => /(?:^|\/)tests\/.*\.(?:spec|test|e2e)\.ts$/.test(file) && !file.includes('.client.'))) {
    issues.push('[empty-host-tests] No Host test roots discovered')
  }
  if (!inventory.some(file => file.includes('/tests/') && file.includes('.client.'))) {
    issues.push('[empty-client-tests] No explicit Client tests discovered')
  }
  const discovered = new Set(inventory)
  const owners = new Map<string, string[]>()
  const own = (files: readonly string[], owner: string): void => {
    for (const file of files) {
      const rows = owners.get(file) ?? []
      rows.push(owner)
      owners.set(file, rows)
      if (!existsSync(resolve(root, file))) issues.push(`[missing-file] ${file}`)
      else if (!discovered.has(file)) issues.push(`[outside-inventory] ${file}`)
    }
  }
  own(manifest.host, 'host')
  own(manifest.client, 'client')
  own(manifest.shared, 'shared')
  for (const leaf of manifest.hostLeaves) own(leaf.files, `host-leaf:${leaf.config}`)
  for (const project of manifest.projectRoots) own(project.files, `project-${project.owner}:${project.config}`)
  own(manifest.compilerFixtures.files, 'compiler-fixture')
  for (const file of manifest.compilerFixtures.files) {
    if (!/^packages\/typert\/generator\/tests\/fixtures\/(?:remote-model|type-model)\//.test(file)) {
      issues.push(`[compiler-fixture-scope] ${file}`)
    }
  }
  for (const file of inventory) {
    const host = file.includes('.host.')
    const client = file.includes('.client.')
    if (host && client) issues.push(`[ambiguous-suffix] ${file}`)
    if (!owners.has(file) && (host || client)) own([file], host ? 'host' : 'client')
    const assignments = owners.get(file) ?? []
    if (assignments.length === 0) issues.push(`[unowned] ${file}`)
    else if (assignments.length !== 1) issues.push(`[owner-count] ${file}: ${assignments.join(',')}`)
    if (file !== 'packages/client/tsdown.client.ts' && assignments.length === 1
      && (host && assignments[0] !== 'host' || client && assignments[0] !== 'client')) {
      issues.push(`[suffix-owner] ${file}: ${assignments[0]}`)
    }
  }
  for (const pending of manifest.pendingHostAdapter) {
    if (!discovered.has(pending.entry)) issues.push(`[pending-missing] ${pending.entry}`)
    if (owners.get(pending.entry)?.join(',') !== 'client') issues.push(`[pending-owner] ${pending.entry}: expected client`)
  }
  const configs = new Map<string, ts.ParsedCommandLine>()
  const getConfig = (path: string): ts.ParsedCommandLine | undefined => {
    const previous = configs.get(path)
    if (previous !== undefined) return previous
    try {
      const parsed = readConfig(root, path)
      configs.set(path, parsed)
      return parsed
    } catch (error) {
      issues.push(`[config] ${path}: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }
  for (const face of ['host', 'client'] as const) {
    const config = getConfig(`tsconfig.${face}.json`)
    if (config === undefined) continue
    if (config.options.noEmit !== true || config.options.noCheck === true || config.options.strict !== true) {
      issues.push(`[aggregate-options] ${face}: requires strict checked noEmit`)
    }
    const expected = new Set([...owners].filter(([, values]) => values.length === 1
      && (values[0] === face || values[0] === 'shared')).map(([file]) => file))
    compareRoots(face, new Set(config.fileNames.map(file => relativePath(root, file))), expected, issues)
  }
  for (const project of manifest.projectRoots) {
    const config = getConfig(project.config)
    if (config === undefined) continue
    const loaded = new Set(config.fileNames.map(file => relativePath(root, file)))
    for (const file of project.files) if (!loaded.has(file)) issues.push(`[project-root-missing] ${project.config}: ${file}`)
    const aggregate = getConfig(`tsconfig.${project.owner}.json`)
    if (aggregate !== undefined && !references(root, aggregate).includes(project.config)) issues.push(`[project-reference] ${project.config}`)
  }
  for (const leaf of manifest.hostLeaves) {
    const config = getConfig(leaf.config)
    if (config !== undefined) {
      compareRoots('host-leaf', new Set(config.fileNames.map(file => relativePath(root, file))), new Set(leaf.files), issues)
      if (config.options.strict !== true || config.options.noCheck === true || config.options.noEmit === true
        || config.options.noEmitOnError !== true || config.options.composite !== true) issues.push(`[host-leaf-options] ${leaf.config}`)
    }
    for (const face of ['host', 'client'] as const) {
      const aggregate = getConfig(`tsconfig.${face}.json`)
      const refs = aggregate === undefined ? [] : references(root, aggregate)
      if (refs.includes(leaf.config) || leaf.prepareConfig !== undefined && refs.includes(leaf.prepareConfig)) {
        issues.push(`[host-leaf-reference] ${face}: independent preparation required`)
      }
    }
    if (leaf.prepareConfig === undefined) issues.push(`[host-leaf-preparation] ${leaf.config}`)
    else {
      const preparation = getConfig(leaf.prepareConfig)
      if (preparation !== undefined && (!references(root, preparation).includes(leaf.config)
        || preparation.fileNames.length !== 0 || preparation.options.noEmit !== true)) {
        issues.push(`[host-leaf-preparation] ${leaf.prepareConfig}`)
      }
    }
  }
  const sharedOptions = getConfig('tsconfig.host.json')?.options
  if (sharedOptions !== undefined) for (const entry of manifest.shared) {
    if (!existsSync(resolve(root, entry))) continue
    try { issues.push(...sharedAugmentations(root, entry, sharedOptions)) }
    catch (error) { issues.push(`[shared-read] ${entry}: ${error instanceof Error ? error.message : String(error)}`) }
  }
  return [...new Set(issues)].sort()
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const issues = collectTestTypeOwnershipViolations(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
  for (const issue of issues) process.stderr.write(`${issue}\n`)
  if (issues.length > 0) process.exitCode = 1
  else process.stdout.write('test-type-ownership: positive ownership, inventory conservation and compiler roots agree.\n')
}
