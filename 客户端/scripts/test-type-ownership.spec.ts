/** Compiler-root ownership regressions; config parsing does not create a TypeScript Program. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it, onTestFinished } from 'vitest'
import { z } from 'zod'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = z.object({
  host: z.array(z.string()),
  client: z.array(z.string()),
  shared: z.array(z.string()),
  hostLeaves: z.array(z.object({ config: z.string(), files: z.array(z.string()) })),
  projectRoots: z.array(z.object({ owner: z.enum(['host', 'client']), config: z.string(), files: z.array(z.string()) })),
  compilerFixtures: z.object({ files: z.array(z.string()) }),
  pendingHostAdapter: z.array(z.object({ entry: z.string(), reason: z.string() })),
}).parse(JSON.parse(readFileSync(resolve(root, 'scripts/test-type-ownership.manifest.json'), 'utf8')))

function config(path: string): ts.ParsedCommandLine {
  const parsed = ts.getParsedCommandLineOfConfigFile(resolve(root, path), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(diagnostic) {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
    },
  })
  if (parsed === undefined) throw new Error(`Cannot read ${path}`)
  if (parsed.errors.length > 0) {
    throw new Error(parsed.errors.map(error => ts.flattenDiagnosticMessageText(error.messageText, '\n')).join('\n'))
  }
  return parsed
}

function relativePath(file: string): string { return relative(root, file).replaceAll('\\', '/') }

const hostConfig = config('tsconfig.host.json')
const clientConfig = config('tsconfig.client.json')
const hostRoots = new Set(hostConfig.fileNames.map(relativePath))
const clientRoots = new Set(clientConfig.fileNames.map(relativePath))

function membership(paths: readonly string[]) {
  return paths.map(file => ({ file, host: hostRoots.has(file), client: clientRoots.has(file) }))
}

describe('test compiler ownership on the real repository', () => {
  it('checks the complete discovered repository corpus against its compiler owners', async () => {
    const { collectTestTypeOwnershipViolations } = await import('./test-type-ownership.ts')
    expect(collectTestTypeOwnershipViolations(root)).toEqual([])
  })

  it('seeds suffixless Host services and local runner configs only in the Host aggregate', () => {
    const paths = [
      'packages/client/ui-connector-account/tests/registry.spec.ts',
      'packages/client/ui-action-cards/tests/cards.spec.ts',
      'packages/client/ui-action-cards/tests/gateway-owner.spec.ts',
      'packages/client/locale/tests/task19.vitest.config.ts',
      'packages/client/ui-plugin-manager/tests/task20.vitest.config.ts',
    ]
    expect(membership(paths)).toEqual(paths.map(file => ({ file, host: true, client: false })))
  })

  it('seeds the suffixless Statistics Client helper rather than the Host Program', () => {
    expect(membership(['packages/experimental/client-ui-stats/tests/fixtures/events.ts'])).toEqual([{
      file: 'packages/experimental/client-ui-stats/tests/fixtures/events.ts', host: false, client: true,
    }])
  })

  it('seeds suffixless browser helpers and component specs only in Client', () => {
    const paths = [
      'packages/client/ui-connector-account/tests/browser.spec.tsx',
      'packages/client/ui-chat/tests/turn-navigator-fixture.ts',
      'packages/client/ui-sidebar-documentpreview/tests/excel-fixture.ts',
      'packages/experimental/client-ui-connectors/tests/page.spec.tsx',
    ]
    expect(membership(paths)).toEqual(paths.map(file => ({ file, host: false, client: true })))
  })

  it('keeps root Vitest configuration and its shared implementation as formal Host roots', () => {
    const paths = ['vitest.config.ts', 'vitest.shared.ts']
    expect(membership(paths)).toEqual(paths.map(file => ({ file, host: true, client: false })))
  })

  it('retains mixed fixtures in Client and exposes their pending Host adapters', () => {
    const paths = manifest.pendingHostAdapter.map(row => row.entry)
    expect(paths.length).toBeGreaterThan(0)
    expect(membership(paths)).toEqual(paths.map(file => ({ file, host: false, client: true })))
    expect(paths.some(file => manifest.shared.includes(file))).toBe(false)
  })

  it('prepares the independent checked Host leaf without seeding it in either aggregate', () => {
    const leaf = manifest.hostLeaves[0]
    if (leaf === undefined) throw new Error('Expected the real Remote Connection Host leaf')
    expect(membership(leaf.files)).toEqual(leaf.files.map(file => ({ file, host: false, client: false })))
    const references = (parsed: ts.ParsedCommandLine) => (parsed.projectReferences ?? [])
      .map(reference => relativePath(ts.resolveProjectReferencePath(reference)))
    expect(references(hostConfig)).not.toContain(leaf.config)
    expect(references(clientConfig)).not.toContain(leaf.config)
    expect(references(hostConfig)).not.toContain('tsconfig.test-host.json')
    expect(references(clientConfig)).not.toContain('tsconfig.test-host.json')
    expect(references(config('tsconfig.test-host.json'))).toEqual([leaf.config])
    const options = config(leaf.config).options
    expect({ strict: options.strict, noCheck: options.noCheck === true, noEmitOnError: options.noEmitOnError })
      .toEqual({ strict: true, noCheck: false, noEmitOnError: true })
  })

  it('preserves every explicitly owned aggregate root without assigning a second owner', () => {
    expect(membership(manifest.host)).toEqual(manifest.host.map(file => ({ file, host: true, client: false })))
    expect(membership(manifest.client)).toEqual(manifest.client.map(file => ({ file, host: false, client: true })))
    expect(membership(manifest.shared)).toEqual(manifest.shared.map(file => ({ file, host: true, client: true })))
  })

  it('keeps the pre-existing compiler-input mini projects and Web-project tests checked by their owners', () => {
    expect(membership(manifest.compilerFixtures.files))
      .toEqual(manifest.compilerFixtures.files.map(file => ({ file, host: false, client: false })))
    for (const project of manifest.projectRoots) {
      const owned = new Set(config(project.config).fileNames.map(relativePath))
      expect(project.files.filter(file => !owned.has(file))).toEqual([])
      expect(membership(project.files)).toEqual(project.files.map(file => ({ file, host: false, client: false })))
    }
  })
})


interface GateFixture {
  root: string
  manifest: {
    version: 1
    description: string
    host: string[]
    client: string[]
    shared: string[]
    hostLeaves: { config: string; files: string[] }[]
    projectRoots: { owner: 'host' | 'client'; config: string; files: string[]; reason: string }[]
    compilerFixtures: { files: string[]; reason: string }
    pendingHostAdapter: { entry: string; reason: string }[]
  }
  write(path: string, value: unknown): void
}

function gateFixture(): GateFixture {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-test-ownership-'))
  onTestFinished(() => { rmSync(directory, { recursive: true, force: true }) })
  function write(path: string, value: unknown): void {
    const file = join(directory, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof value === 'string' ? value : `${JSON.stringify(value)}\n`)
  }
  const manifest: GateFixture['manifest'] = {
    version: 1, description: 'A complete controlled ownership corpus.',
    host: ['packages/host/one/tests/service.spec.ts', 'packages/client/one/tests/local.vitest.config.ts'],
    client: ['packages/client/one/tests/helper.ts'],
    shared: ['benchmarks/support/pure.ts'],
    hostLeaves: [], projectRoots: [], compilerFixtures: { files: [], reason: 'No compiler input data.' }, pendingHostAdapter: [],
  }
  write('tsconfig.base.json', { compilerOptions: { strict: true, composite: true, target: 'ES2024', module: 'ESNext', moduleResolution: 'Bundler' } })
  write('tsconfig.host.json', { extends: './tsconfig.base.json', compilerOptions: { noEmit: true }, files: [...manifest.host, ...manifest.shared] })
  write('tsconfig.client.json', { extends: './tsconfig.base.json', compilerOptions: { noEmit: true, jsx: 'react-jsx' },
    files: [...manifest.client, ...manifest.shared, 'packages/client/one/tests/view.client.spec.tsx'] })
  for (const path of [...manifest.host, ...manifest.client, ...manifest.shared, 'packages/client/one/tests/view.client.spec.tsx']) write(path, 'export {}\n')
  return { root: directory, manifest, write }
}

async function gate(fixture: GateFixture): Promise<string[]> {
  const file = new URL('./test-type-ownership.ts', import.meta.url)
  expect(existsSync(file), 'the executable ownership gate exists after the real compiler-root RED').toBe(true)
  if (!existsSync(file)) return ['[gate-missing]']
  const { collectTestTypeOwnershipViolations } = await import('./test-type-ownership.ts')
  return collectTestTypeOwnershipViolations(fixture.root, fixture.manifest)
}

describe('ownership gate admission and rejection', () => {
  it('accepts an exact positive corpus and repeated checks do not share mutable state', async () => {
    const fixture = gateFixture()
    const results = await Promise.all([gate(fixture), gate(fixture)])
    expect(results).toEqual([[], []])
  })

  it('rejects a new suffixless helper even if a broad compiler include would admit it', async () => {
    const fixture = gateFixture()
    fixture.write('packages/client/one/tests/new-helper.ts', 'export {}\n')
    expect(await gate(fixture)).toContain('[unowned] packages/client/one/tests/new-helper.ts')
  })

  it('rejects one physical file assigned to two positive owners', async () => {
    const fixture = gateFixture()
    fixture.manifest.client.push('packages/host/one/tests/service.spec.ts')
    expect(await gate(fixture)).toContain('[owner-count] packages/host/one/tests/service.spec.ts: host,client')
  })

  it('rejects a stale manifest path and a narrowed test corpus', async () => {
    const fixture = gateFixture()
    fixture.manifest.host.push('packages/host/one/tests/missing.spec.ts')
    expect(await gate(fixture)).toContain('[missing-file] packages/host/one/tests/missing.spec.ts')
    rmSync(join(fixture.root, 'packages/host/one/tests/service.spec.ts'))
    expect((await gate(fixture)).some(issue => issue.startsWith('[empty-host-tests]'))).toBe(true)
  })

  it('rejects a Client file seeded in Host even when Client still has the same file', async () => {
    const fixture = gateFixture()
    fixture.write('tsconfig.host.json', { extends: './tsconfig.base.json', compilerOptions: { noEmit: true },
      files: [...fixture.manifest.host, ...fixture.manifest.shared, 'packages/client/one/tests/helper.ts'] })
    expect(await gate(fixture)).toContain('[roots-host-extra] packages/client/one/tests/helper.ts')
  })

  it('derives a new explicit Client face but rejects it until the compiler roots include it', async () => {
    const fixture = gateFixture()
    fixture.write('packages/client/one/tests/new.client.spec.ts', 'export {}\n')
    expect(await gate(fixture)).toContain('[roots-client-missing] packages/client/one/tests/new.client.spec.ts')
  })

  it('uses declaration syntax rather than comments when rejecting Cordis augmentation in shared files', async () => {
    const fixture = gateFixture()
    fixture.write('benchmarks/support/pure.ts', '// declare module \'@deepseek-ai/cordis\' {}\n'
      + 'export const text = "declare module \'@deepseek-ai/cordis\' {}"\n')
    expect(await gate(fixture)).toEqual([])
    fixture.write('benchmarks/support/pure.ts', 'export {}\ndeclare module \'@deepseek-ai/cordis\' { interface Context { forbidden: string } }\n')
    expect((await gate(fixture)).some(issue => issue.startsWith('[shared-augmentation] benchmarks/support/pure.ts'))).toBe(true)
  })

  it('rejects a shared re-export or type import that reaches another Cordis face', async () => {
    const fixture = gateFixture()
    fixture.write('packages/host/one/src/index.ts', "export {}\ndeclare module '@deepseek-ai/cordis' { interface Context { hostFace: string } }\n")
    fixture.write('benchmarks/support/pure.ts', "export type * from '../../packages/host/one/src/index.ts'\n")
    expect((await gate(fixture)).some(issue => issue.startsWith('[shared-augmentation] benchmarks/support/pure.ts'))).toBe(true)
  })

  it('does not allow a pending Host adapter to relabel mixed Client code as shared', async () => {
    const fixture = gateFixture()
    fixture.manifest.pendingHostAdapter.push({ entry: 'benchmarks/support/pure.ts', reason: 'Host adapter pending.' })
    expect(await gate(fixture)).toContain('[pending-owner] benchmarks/support/pure.ts: expected client')
  })

  it('fails closed on malformed JSON metadata instead of silently shrinking the manifest', async () => {
    const fixture = gateFixture()
    fixture.write('scripts/test-type-ownership.manifest.json', { version: 1, host: [] })
    const { collectTestTypeOwnershipViolations } = await import('./test-type-ownership.ts')
    expect(collectTestTypeOwnershipViolations(fixture.root).some(issue => issue.startsWith('[manifest]'))).toBe(true)
  })
})
