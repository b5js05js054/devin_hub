/** Source-only diagnostics for task-owned entrypoints; emits no workspace artifacts. */
import ts from 'typescript'
const config = ts.readConfigFile('tsconfig.base.json', ts.sys.readFile)
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd())
const roots = [
  'packages/experimental/environment/src/index.ts',
  'packages/experimental/terminal-panel/src/index.ts',
  'packages/api/terminal-controller/src/index.ts',
  'packages/experimental/forge/src/index.ts',
  'packages/experimental/forge-github/src/index.ts',
  'packages/experimental/forge-gitlab/src/index.ts',
]
const program = ts.createProgram(roots, { ...parsed.options, noEmit: true, composite: false, incremental: false, rootDir: undefined })
const all = ts.getPreEmitDiagnostics(program)
const scopes = ['packages/experimental/environment/', 'packages/experimental/terminal-panel/', 'packages/experimental/forge/',
  'packages/experimental/forge-github/', 'packages/experimental/forge-gitlab/', 'packages/api/terminal-controller/src/']
const owned = all.filter(d => d.file && scopes.some(scope => d.file.fileName.split(String.fromCharCode(92)).join('/').includes(scope)))
console.log(ts.formatDiagnosticsWithColorAndContext(owned, { getCurrentDirectory: ts.sys.getCurrentDirectory, getCanonicalFileName: file => file, getNewLine: () => String.fromCharCode(10) }))
console.log(JSON.stringify({ roots: roots.length, ownedDiagnostics: owned.length, allDiagnostics: all.length }))
process.exitCode = owned.length ? 1 : 0
