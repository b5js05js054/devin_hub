/** Check the browser DTO dependency graph without compiling Host implementations. */
import assert from 'node:assert/strict'
import path from 'node:path'
import ts from 'typescript'

const configPath = path.resolve('packages/api/terminal-controller/tsconfig.client.json')
const config = ts.readConfigFile(configPath, ts.sys.readFile)
assert.equal(config.error, undefined)
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath))
assert.equal(parsed.errors.length, 0)
assert.ok(!parsed.options.types?.includes('node'), 'Client DTOs must not require ambient Node types')
const entry = path.resolve('packages/api/terminal-controller/src/types.ts')
const pending = [entry]
const visited = new Set()
while (pending.length > 0) {
  const file = pending.pop()
  if (visited.has(file)) continue
  visited.add(file)
  const source = ts.sys.readFile(file)
  assert.notEqual(source, undefined, `Missing dependency: ${file}`)
  for (const dependency of ts.preProcessFile(source).importedFiles) {
    assert.ok(!dependency.fileName.startsWith('node:'), `Browser DTO imports Node module: ${dependency.fileName}`)
    const resolved = ts.resolveModuleName(dependency.fileName, file, parsed.options, ts.sys).resolvedModule
    assert.ok(resolved, `Unresolved dependency: ${dependency.fileName} from ${file}`)
    assert.ok(!resolved.resolvedFileName.replaceAll('\\', '/').includes('/packages/subprocess/'),
      `Browser DTO imports Host subprocess definitions: ${resolved.resolvedFileName}`)
    pending.push(resolved.resolvedFileName)
  }
}
const program = ts.createProgram([entry], {
  ...parsed.options, noEmit: true, composite: false, incremental: false, rootDir: undefined,
})
const diagnostics = ts.getPreEmitDiagnostics(program)
const owned = diagnostics.filter(diagnostic => !diagnostic.file
  || diagnostic.file.fileName.replaceAll('\\', '/').includes('/packages/api/terminal-controller/'))
if (owned.length > 0) {
  console.error(ts.formatDiagnosticsWithColorAndContext(owned, {
    getCurrentDirectory: ts.sys.getCurrentDirectory,
    getCanonicalFileName: file => file,
    getNewLine: () => '\n',
  }))
}
assert.equal(owned.length, 0, 'Browser DTOs must compile with the Client compiler options')
console.log(JSON.stringify({ sourceFiles: visited.size, controllerDiagnostics: owned.length,
  dependencyDiagnostics: diagnostics.length - owned.length }))
