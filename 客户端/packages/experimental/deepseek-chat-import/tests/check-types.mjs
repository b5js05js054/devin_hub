/** Source-only diagnostics for scoped packages; no output or aggregate changes. */
import ts from 'typescript'
import { resolve } from 'node:path'
const root = process.cwd()
let failed = false
for (const config of process.argv.slice(2)) {
  const loaded = ts.readConfigFile(config, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(loaded.config, ts.sys, resolve(root, config, '..'))
  const options = { ...parsed.options, composite: false, incremental: false, noEmit: true, rootDir: root }
  const program = ts.createProgram({ rootNames: parsed.fileNames, options })
  const diagnostics = ts.getPreEmitDiagnostics(program).filter(item => item.file && /packages[\\/](schedule[\\/]|client[\\/]ui-schedule[\\/]|experimental[\\/]deepseek-chat-import[\\/])/.test(item.file.fileName))
  console.log(config + ': ' + diagnostics.length + ' scoped source diagnostics')
  if (diagnostics.length) { console.log(ts.formatDiagnosticsWithColorAndContext(diagnostics, { getCanonicalFileName: x => x, getCurrentDirectory: () => root, getNewLine: () => '\n' })); failed = true }
}
process.exitCode = failed ? 1 : 0
