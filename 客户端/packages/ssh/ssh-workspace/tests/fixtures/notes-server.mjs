// Fixed, local LSP fixture. Return the synchronized text, cwd and URI as one document symbol.
import { encodeMessage, MessageDecoder } from '@deepseek-ai/dsh-lsp-stdio'
const decoder = new MessageDecoder(64 * 1024)
let document
let workspace
process.stdin.on('data', chunk => {
  for (const msg of decoder.push(chunk)) {
    let result
    if (msg.method === 'initialize') {
      workspace = msg.params.rootUri
      result = { capabilities: { textDocumentSync: 1, documentSymbolProvider: true } }
    } else if (msg.method === 'textDocument/didOpen') { document = msg.params.textDocument; continue }
    else if (msg.method === 'textDocument/documentSymbol') {
      const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
      result = [{ name: document.text, detail: JSON.stringify({ cwd: process.cwd(), workspace, document: document.uri }), kind: 15, range, selectionRange: range }]
    } else if (msg.method === 'shutdown') result = null
    else if (msg.method === 'exit') { process.exit(0) }
    else continue
    process.stdout.write(encodeMessage({ jsonrpc: '2.0', id: msg.id, result }))
  }
})
