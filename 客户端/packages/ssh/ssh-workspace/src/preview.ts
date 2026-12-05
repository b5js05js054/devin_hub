/** A revocable, read-only loopback view of one selected workspace document. */
import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'

const elements = new Set('article aside blockquote br caption code dd del details div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i li main mark nav ol p pre section small span strong sub summary sup table tbody td th thead tr ul b'.split(' '))
const escapeHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** Retain document structure and inline declarations without introducing navigable elements. */
function staticPage(source: string, title: string): string {
  const label = escapeHtml(title)
  const parts = ['<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>', label,
    '</title><header style="font:14px/1.5 ui-monospace,monospace;overflow-wrap:anywhere;padding:0.75em 0;border-block-end:1px solid"><bdi>', label, '</bdi></header>']
  const pending: Array<DefaultTreeAdapterTypes.ChildNode | string> = parseFragment(source).childNodes.reverse()
  while (pending.length) {
    const node = pending.pop()!
    if (typeof node === 'string') { parts.push(node); continue }
    if ('value' in node) { parts.push(escapeHtml(node.value)); continue }
    if (!('tagName' in node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
    if (node.tagName === 'a') { for (const child of node.childNodes.reverse()) pending.push(child); continue }
    if (!elements.has(node.tagName)) continue
    const style = node.attrs.find(attr => attr.name === 'style')
    parts.push('<', node.tagName, style ? ' style="' + escapeHtml(style.value) + '"' : '', '>')
    if (node.tagName === 'br' || node.tagName === 'hr') continue
    pending.push('</' + node.tagName + '>')
    for (const child of node.childNodes.reverse()) pending.push(child)
  }
  return parts.join('')
}

/** One page per workspace generation. A new document revokes the previous URL. */
export class WorkspacePreview {
  private readonly server: Server
  private readonly ready: Promise<string>
  private current: { path: string; title: string; read: () => Promise<string> } | undefined
  private closing: Promise<void> | undefined

  constructor(private readonly signal: AbortSignal) {
    signal.throwIfAborted()
    this.server = createServer((req, res) => {
      const address = this.server.address()
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
      const page = this.current
      if (!address || typeof address === 'string' || req.headers.host !== '127.0.0.1:' + address.port || !page || req.url !== page.path || signal.aborted) { res.writeHead(404).end(); return }
      if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }).end(); return }
      void page.read().then(text => {
        if (signal.aborted || page !== this.current) { res.writeHead(410).end(); return }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(staticPage(text, page.title))
      }).catch(() => { res.writeHead(410).end() }) // File removed, changed, or disconnected during this read.
    })
    this.ready = new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address()
        if (addr && typeof addr === 'object') resolve('http://127.0.0.1:' + addr.port)
        else reject(new Error('Workspace preview unavailable'))
      })
    })
  }

  /**
   * Publish one document on the bound loopback listener.
   * @param title - readable workspace and document identity.
   * @param read - retrieve current markup within this generation.
   * @returns the local URL for this document.
   */
  async show(title: string, read: () => Promise<string>): Promise<string> {
    const base = await this.ready
    this.signal.throwIfAborted()
    const path = '/' + randomBytes(24).toString('hex')
    this.current = { title, path, read }
    return base + path
  }

  /** Revoke all URLs and release the local listener and accepted sockets. */
  close(): Promise<void> {
    this.current = undefined
    this.closing ??= this.ready.then(() => new Promise<void>((resolve, reject) => {
      this.server.close(err => err ? reject(err) : resolve())
      this.server.closeAllConnections()
    }), () => {}) // A failed bind owns no listener.
    return this.closing
  }
}
