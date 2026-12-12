/** Check only these packages' source diagnostics without emitting artifacts or following aggregate projects. */
import ts from 'typescript'
import { resolve } from 'node:path'
const root = process.cwd()
const packages = ['packages/experimental/client-ui-sidechat', 'packages/experimental/timeline']
const base = ts.readConfigFile(resolve(root, 'tsconfig.base.client.json'), ts.sys.readFile)
const config = ts.parseJsonConfigFileContent(base.config, ts.sys, root, { noEmit: true, composite: false, incremental: false, rootDir: root, jsx: ts.JsxEmit.ReactJSX }, resolve(root, 'tsconfig.base.client.json'))
const files = ts.sys.readDirectory(resolve(root, 'packages/experimental'), ['.ts', '.tsx'], undefined, packages.flatMap(path => [path.replace('packages/experimental/', '') + '/src/**/*.ts', path.replace('packages/experimental/', '') + '/src/**/*.tsx']))
const diagnostics = []
for (const face of ['host', 'client']) {
  const roots = files.filter(file => face === 'host' ? !file.includes('/src/client/') && !file.endsWith('css-modules.d.ts') : file.includes('/src/client/') || file.endsWith('css-modules.d.ts'))
  const program = ts.createProgram(roots, config.options)
  for (const file of roots) { const source = program.getSourceFile(file); if (source) diagnostics.push(...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)) }
}
console.log(ts.formatDiagnosticsWithColorAndContext(diagnostics, { getCanonicalFileName: value => value, getCurrentDirectory: () => root, getNewLine: () => '\n' }))
console.log(`Checked ${files.length} owned source files: ${diagnostics.length} diagnostics.`)
process.exitCode = diagnostics.length > 0 ? 1 : 0
