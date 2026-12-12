/** Compile the public Hoc registration and render API against source, not built declarations. */
import { resolve } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'

it('derives Hoc children and checks registrations without widening the existing slot kinds', () => {
  const root = resolve(import.meta.dirname, '../../../..')
  const config = ts.readConfigFile(resolve(root, 'tsconfig.base.client.json'), ts.sys.readFile)
  if (config.error !== undefined) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'))
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
  const entries = ['fixtures/hoc-types.tsx', 'type-chain.client.spec.tsx', 'hoc.client.spec.ts', 'hoc-loader.client.spec.tsx']
  const program = ts.createProgram(entries.map(path => resolve(import.meta.dirname, path)), {
    ...parsed.options, composite: false, incremental: false, noEmit: true,
    declaration: false, declarationMap: false, types: ['node', 'client-build-environment'],
  })
  // Dependencies retain their own compiler programs; check the real slot sources and consumer fixture here.
  const sources = program.getSourceFiles().filter(file => file.fileName.replaceAll('\\', '/').includes('/packages/client/ui-slots/'))
  const diagnostics = [
    ...program.getOptionsDiagnostics(),
    ...sources.flatMap(file => [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]),
  ]
  expect(diagnostics.map((diagnostic) => {
    const position = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0)
    return `${diagnostic.file?.fileName ?? 'options'}:${(position?.line ?? 0) + 1} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`
  })).toEqual([])
}, 60_000)
