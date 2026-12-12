/** Source-only diagnostics for the MCP and connector task; emits no files. */
import ts from 'typescript'
import { resolve } from 'node:path'
const root = resolve(import.meta.dirname, '../..')
const parsed = ts.getParsedCommandLineOfConfigFile(resolve(root, 'tsconfig.base.json'), { noEmit: true, composite: false, incremental: false, rootDir: undefined, jsx: ts.JsxEmit.ReactJSX, skipLibCheck: true }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic(d) { console.error(ts.flattenDiagnosticMessageText(d.messageText, '\n')) } })
const scopes = ['packages/mcp/mcp-client/src', 'packages/mcp/mcp-manager/src', 'packages/mcp/mcp-account/src', 'packages/connector', 'packages/client/ui-connector-account/src', 'packages/experimental/client-ui-connectors/src']
const files = scopes.flatMap(scope => ts.sys.readDirectory(resolve(root, scope), ['.ts', '.tsx'], ['**/node_modules', '**/tests'], ['**/*']))
const program = ts.createProgram(files, parsed.options)
const diagnostics = ts.getPreEmitDiagnostics(program).filter(d => d.file && scopes.some(scope => d.file.fileName.replaceAll('\\', '/').startsWith(resolve(root, scope).replaceAll('\\', '/'))))
const format = { getCurrentDirectory: () => root, getCanonicalFileName: f => f, getNewLine: () => '\n' }
console.log(ts.formatDiagnostics(diagnostics, format))
console.log('Scoped source diagnostics:', diagnostics.length)
process.exitCode = diagnostics.length ? 1 : 0
