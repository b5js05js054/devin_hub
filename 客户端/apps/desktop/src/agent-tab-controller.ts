/** Same-document CDP execution for a user-authorized Electron guest. */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import type { AgentBrowserOutput } from '@deepseek-ai/dsh-browser-use/types'

type Message = (event: object, method: string, data: unknown, session?: string) => void
interface Image { toPNG(): Buffer }
interface Guest {
  getURL(): string
  getTitle(): string
  isDestroyed(): boolean
  capturePage?(): Promise<Image>
  debugger: {
    attach(version: string): void
    detach(): void
    isAttached(): boolean
    sendCommand(method: string, params?: Record<string, unknown>): Promise<unknown>
    on(name: 'message', listener: Message): unknown
    off(name: 'message', listener: Message): unknown
  }
}
type Row = AgentBrowserOutput['results'][number]
type JsonValue = NonNullable<Row['result']>
type Ref = { readonly documentToken: string; readonly property: string; readonly marker: string; readonly selector: string }
function object(value: unknown): Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {} }
function fail(command: readonly string[], error: string): Row { return { command: [...command], success: false, error } }
function ok(command: readonly string[], value?: Record<string, JsonValue>): Row {
  return value === undefined ? { command: [...command], success: true } : { command: [...command], success: true, result: value }
}
function failureMessage(error: unknown, signal: AbortSignal): string {
  return signal.aborted ? 'Agent control stopped before this command completed.'
    : error instanceof Error ? error.message : 'The browser command failed.'
}

/** Execute supported page operations in one attached DevTools target. */
export class AgentTabController {
  private attached = false
  private active = false
  private refs = new Map<string, Ref>()
  private documentToken: string | undefined
  private documentId: number | undefined
  private documentUrl: string | undefined
  constructor(
    private readonly guest: Guest,
    private readonly outputDirectory: string,
    private readonly allowed: (url: string) => boolean,
  ) {}
  /** Whether this controller or another debugger currently owns the guest. */
  get busy(): boolean { return this.active || this.guest.debugger.isAttached() }

  /**
   * Execute one ordered same-page batch; aborted or revoked commands never fall back to CLI.
   * @param commands - ordered commands targeting this guest document.
   * @param signal - cancellation that stops the batch before another command starts.
   * @returns command outcomes, skipped count, and captured file paths after debugger cleanup.
   */
  async run(commands: readonly (readonly string[])[], signal: AbortSignal): Promise<AgentBrowserOutput> {
    if (this.guest.isDestroyed()) return { results: [fail(commands[0] ?? [], 'The browser guest is no longer available.')], skipped: Math.max(0, commands.length - 1), files: [] }
    await mkdir(this.outputDirectory, { recursive: true })
    if (this.busy) return { results: [fail(commands[0] ?? [], 'The page debugger is busy; stop Local Debug before allowing Agent control.')], skipped: Math.max(0, commands.length - 1), files: [] }
    this.active = true
    const results: Row[] = []; const files: string[] = []
    try {
      try { this.guest.debugger.attach('1.3'); this.attached = true; await this.send('Runtime.enable', signal); await this.send('Page.enable', signal) }
      catch (error) { results.push(fail(commands[0] ?? [], signal.aborted ? 'Agent control stopped before this command completed.' : error instanceof Error ? error.message : 'Debugger setup failed.')); return { results, skipped: Math.max(0, commands.length - results.length), files } }
      for (const command of commands) {
        if (signal.aborted || this.guest.isDestroyed()) { results.push(fail(command, 'Agent control stopped before this command completed.')); break }
        try { results.push(ok(command, await this.execute(command, signal, files))) }
        catch (error) { results.push(fail(command, failureMessage(error, signal))); break }
      }
      return { results, skipped: commands.length - results.length, files }
    } finally {
      this.active = false
      if (this.attached) {
        try { this.guest.debugger.detach() } catch (_error) { /* Guest teardown already detached. */ }
        this.attached = false
      }
    }
  }

  private async execute(command: readonly string[], signal: AbortSignal, files: string[]): Promise<Record<string, JsonValue> | undefined> {
    const name = command[0]
    if ((name === 'get' || name === 'open' || name === 'navigation') && command.length !== 2) throw new Error('Unsupported arguments for same-page ' + name + '.')
    if ((name === 'back' || name === 'reload') && command.length !== 1) throw new Error('Unsupported arguments for same-page ' + name + '.')
    if (name === 'get') { if (command[1] === 'url') return { url: this.guest.getURL() }; if (command[1] === 'title') return { title: this.guest.getTitle() }; throw new Error('Unsupported get target; use get url or get title.') }
    if (name === 'open' || name === 'navigation') { const url = command[1]; if (typeof url !== 'string' || !this.allowed(url)) throw new Error('Only allowed HTTP(S) pages can be opened in this guest.'); this.invalidateDocument(); await this.navigateAndWait('Page.navigate', signal, { url }); return { url } }
    if (name === 'snapshot') return this.snapshot(command, signal)
    if (name === 'scroll') {
      const direction = command[1]
      if (direction === undefined || !['up', 'down', 'left', 'right'].includes(direction) || command.length > 3) throw new Error('scroll requires up, down, left, or right and an optional pixel distance.')
      const distance = command[2] === undefined ? undefined : Number(command[2])
      if (distance !== undefined && (!Number.isFinite(distance) || distance < 0)) throw new Error('Scroll distance must be a non-negative number.')
      const horizontal = direction === 'left' || direction === 'right'
      const sign = direction === 'left' || direction === 'up' ? -1 : 1
      const amount = distance === undefined ? (horizontal ? 'innerWidth' : 'innerHeight') : String(distance)
      await this.evaluate('window.scrollBy(' + (horizontal ? String(sign) + '*' + amount : '0') + ',' + (horizontal ? '0' : String(sign) + '*' + amount) + ')', signal)
      return { direction }
    }
    if (name === 'click' || name === 'fill' || name === 'type' || name === 'check' || name === 'select') {
      const escaped = (name === 'fill' || name === 'type') && command[2] === '--'
      const expected = name === 'click' || name === 'check' ? 2 : escaped ? 4 : 3
      if (command.length !== expected) throw new Error('Unsupported arguments for same-page ' + name + '.')
      return this.element(command, signal, name, command[escaped ? 3 : 2] ?? '')
    }
    if (name === 'press') {
      const chord = command[1]
      if (chord === undefined || command.length !== 2) throw new Error('press requires one key or modifier chord.')
      const parts = chord.split('+'); const key = parts.pop() ?? ''
      const masks: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }
      let modifiers = 0
      for (const modifier of parts) {
        const mask = masks[modifier]
        if (mask === undefined) throw new Error('Unsupported key modifier: ' + modifier)
        modifiers |= mask
      }
      const keys: Record<string, number> = {
        Backspace: 8, Tab: 9, Enter: 13, Escape: 27, Space: 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
        ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46,
      }
      const letter = /^[a-z]$/iu.test(key); const digit = /^[0-9]$/u.test(key)
      const windowsVirtualKeyCode = keys[key] ?? (letter || digit ? key.toUpperCase().charCodeAt(0) : undefined)
      if (windowsVirtualKeyCode === undefined) throw new Error('Unsupported key: ' + key)
      const fields = { key: key === 'Space' ? ' ' : key, code: letter ? 'Key' + key.toUpperCase() : digit ? 'Digit' + key : key, modifiers, windowsVirtualKeyCode }
      await this.send('Input.dispatchKeyEvent', signal, {
        type: 'keyDown', ...fields,
        ...key.toLowerCase() === 'a' && (modifiers === 2 || modifiers === 4) ? { commands: ['selectAll'] } : {},
      })
      await this.send('Input.dispatchKeyEvent', signal, { type: 'keyUp', ...fields })
      if (key.toLowerCase() === 'a' && (modifiers === 2 || modifiers === 4)) {
        // An embedded guest without native focus can receive key events without the editing default action.
        await this.evaluate(
          "(() => { const target=document.activeElement; if(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) target.select(); else if(!document.execCommand('selectAll')) throw new Error('The page did not select its content'); })()",
          signal,
        )
      }
      return { key: chord }
    }
    if (name === 'back') { const history = object(await this.send('Page.getNavigationHistory', signal)) as { entries?: { id: number }[]; currentIndex?: number }; const entry = history.entries?.[(history.currentIndex ?? 0) - 1]; if (!entry) throw new Error('No previous page is available.'); this.invalidateDocument(); await this.navigateAndWait('Page.navigateToHistoryEntry', signal, { entryId: entry.id }); return { url: this.guest.getURL() } }
    if (name === 'reload') { this.invalidateDocument(); await this.navigateAndWait('Page.reload', signal); return { url: this.guest.getURL() } }
    if (name === 'screenshot') {
      if (this.guest.capturePage === undefined) throw new Error('Screenshot is unavailable for this guest.')
      if (command.length > 2 || command[1]?.startsWith('-')) throw new Error('Same-page screenshots capture the visible viewport; flags are not supported.')
      const filename = command[1] === undefined || command[1] === '' ? 'agent-' + randomUUID() + '.png' : command[1]
      if (filename.split('').some(character => character.charCodeAt(0) < 32 || '/:*?"<>|'.includes(character) || character.charCodeAt(0) === 92) || filename === '.' || filename === '..') throw new Error('Screenshot path must be a plain file name in the Host-readable output directory.')
      const path = join(this.outputDirectory, filename); await writeFile(path, (await this.guest.capturePage()).toPNG(), { flag: 'wx', mode: 0o600 }); files.push(path); return { path }
    }
    throw new Error('Unsupported same-page browser command: ' + (name ?? '(empty)') + '. Use snapshot, click, fill, type, press, navigation, back, reload, check, select, scroll, get, or screenshot.')
  }

  private invalidateDocument(): void {
    this.documentToken = undefined; this.documentId = undefined; this.documentUrl = undefined; this.refs.clear()
  }

  private async snapshot(command: readonly string[], signal: AbortSignal): Promise<{ snapshot: string }> {
    let interactive = false; let urls = false; let selector: string | undefined
    for (let index = 1; index < command.length; index++) {
      const option = command[index]
      if (option === '-i') interactive = true
      else if (option === '-u') urls = true
      else if (option === '-s' && command[index + 1] !== undefined) selector = command[++index]
      else throw new Error('Unsupported snapshot option: ' + String(option) + '.')
    }
    const documentToken = randomUUID(); const property = '__dshAgentRef_' + randomUUID().replaceAll('-', '')
    this.documentToken = documentToken; this.documentUrl = this.guest.getURL(); this.refs.clear()
    const document = object(object(await this.send('DOM.getDocument', signal)).root)
    if (typeof document.backendNodeId !== 'number') throw new Error('The browser did not identify its document.')
    this.documentId = document.backendNodeId
    const expression = '(() => { const rows=[]; const root=' + (selector === undefined ? 'document.body' : 'document.querySelector(' + JSON.stringify(selector) + ')') + "; if(!root) throw new Error('Snapshot scope not found'); const all=[...root.querySelectorAll('button,a,input,textarea,select,[role]')]; if(root.matches('button,a,input,textarea,select,[role]')) all.unshift(root); const documentToken=" + JSON.stringify(documentToken) + '; const property=' + JSON.stringify(property) + '; if(!' + JSON.stringify(interactive) + ") rows.push((root.innerText||root.textContent||'').trim()); for(let i=0;i<all.length;i++){const el=all[i]; const ref='e'+(i+1); el.dataset.dshAgentRef=ref; el[property]=documentToken+':'+ref; const text=(el.innerText||el.textContent||el.getAttribute('aria-label')||el.getAttribute('name')||el.value||'').trim().replace(/\\s+/g,' '); const link=" + JSON.stringify(urls) + " && el.tagName==='A' ? ' [url='+el.href+']' : ''; rows.push('- '+el.tagName.toLowerCase()+' '+JSON.stringify(text.slice(0,200))+' [ref='+ref+']'+link)} document.documentElement.dataset.dshAgentDocument=documentToken; return rows.join('\\n')})()"
    const response = await this.evaluate(expression, signal); const value = response.value
    if (typeof value !== 'string') throw new Error('The page returned no snapshot.')
    for (const match of value.matchAll(/\[ref=(e[0-9]+)\]/gu)) {
      const ref = String(match[1])
      this.refs.set(ref, { documentToken, property, marker: documentToken + ':' + ref, selector: '[data-dsh-agent-ref="' + ref + '"]' })
    }
    return { snapshot: value }
  }

  private async element(
    command: readonly string[], signal: AbortSignal, action: string, value: string,
  ): Promise<Record<string, JsonValue>> {
    const ref = command[1]; const target = typeof ref === 'string' ? this.refs.get(ref.startsWith('@') ? ref.slice(1) : ref) : undefined
    if (ref === undefined || target === undefined || target.documentToken !== this.documentToken || this.documentUrl !== this.guest.getURL()) throw new Error('Unknown ref; run snapshot -i before interacting with the page.')
    const document = object(object(await this.send('DOM.getDocument', signal)).root)
    if (document.backendNodeId !== this.documentId) throw new Error('Unknown ref; run snapshot -i again after the document changed.')
    const expression = '(() => { const documentToken=' + JSON.stringify(target.documentToken) + '; const property=' + JSON.stringify(target.property) + '; const marker=' + JSON.stringify(target.marker) + "; if(document.documentElement.dataset.dshAgentDocument!==documentToken) throw new Error('The page document changed; run snapshot -i again'); const el=document.querySelector(" + JSON.stringify(target.selector) + "); if(!el || el[property]!==marker) throw new Error('Node is detached from the page'); const action=" + JSON.stringify(action) + '; const value=' + JSON.stringify(value) + "; if(action==='click') el.click(); else if(action==='fill'){if(!(el instanceof HTMLInputElement) && !(el instanceof HTMLTextAreaElement)) throw new Error('The target does not accept text'); const prototype=el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; const setter=Object.getOwnPropertyDescriptor(prototype,'value').set; el.focus(); setter.call(el,value); el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertReplacementText',data:value})); el.dispatchEvent(new Event('change',{bubbles:true}));} else if(action==='type'){el.focus(); if(typeof el.setRangeText==='function'){const start=el.selectionStart??el.value.length; const end=el.selectionEnd??start; el.setRangeText(value,start,end,'end'); el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));} else if(el.isContentEditable){if(!document.execCommand('insertText',false,value)) throw new Error('Text insertion failed');} else throw new Error('The target does not accept text');} else if(action==='check'){if(!(el instanceof HTMLInputElement) || !['checkbox','radio'].includes(el.type)) throw new Error('The target is not checkable'); if(!el.checked) el.click(); if(!el.checked) throw new Error('The page did not accept the checked state');} else if(action==='select'){if(!(el instanceof HTMLSelectElement)) throw new Error('The target is not a select control'); const option=[...el.options].find(option=>option.value===value); if(!option || option.disabled) throw new Error('The requested option is unavailable'); el.value=value; el.dispatchEvent(new Event('change',{bubbles:true})); if(el.value!==value) throw new Error('The page did not accept the selected option');} return true })()"
    await this.evaluate(expression, signal)
    return { ref, ...(value === '' ? {} : { value }) }
  }

  private async evaluate(expression: string, signal: AbortSignal): Promise<Record<string, unknown>> {
    const response = object(await this.send('Runtime.evaluate', signal, { expression, returnByValue: true, awaitPromise: true }))
    const exception = object(response.exceptionDetails)
    if (Object.keys(exception).length > 0) throw new Error(this.exceptionMessage(exception))
    const result = object(response.result); const resultException = object(result.exceptionDetails)
    if (Object.keys(resultException).length > 0) throw new Error(this.exceptionMessage(resultException))
    return result
  }

  private exceptionMessage(exception: Record<string, unknown>): string {
    const description = exception.text ?? object(exception.exception).description
    return typeof description === 'string' ? description : 'The page script failed.'
  }

  private async navigateAndWait(method: string, signal: AbortSignal, params?: Record<string, unknown>): Promise<void> {
    const tree = object(object(await this.send('Page.getFrameTree', signal)).frameTree); const frameId = object(tree.frame).id
    if (typeof frameId !== 'string') throw new Error('The browser did not report its main frame.')
    signal.throwIfAborted()
    const loaded = Promise.withResolvers<void>()
    let stopping: Promise<Error | undefined> | undefined
    const onMessage: Message = (_event, eventMethod, data) => {
      if ((eventMethod === 'Page.frameStoppedLoading' || eventMethod === 'Page.navigatedWithinDocument')
        && object(data).frameId === frameId) loaded.resolve()
    }
    const onAbort = (): void => {
      stopping ??= this.guest.debugger.sendCommand('Page.stopLoading').then(() => undefined, (error: unknown) => error instanceof Error ? error : new Error(String(error)))
      loaded.resolve()
    }
    this.guest.debugger.on('message', onMessage)
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      try {
        const response = await this.guest.debugger.sendCommand(method, params)
        const errorText = object(response).errorText
        if (typeof errorText === 'string' && errorText !== '') throw new Error(errorText)
        await loaded.promise
      } finally {
        const stopError = await stopping
        if (stopError !== undefined) throw stopError
      }
      signal.throwIfAborted()
    } finally {
      this.guest.debugger.off('message', onMessage)
      signal.removeEventListener('abort', onAbort)
    }
  }

  private async send(method: string, signal: AbortSignal, params?: Record<string, unknown>): Promise<unknown> {
    signal.throwIfAborted()
    const value = await this.guest.debugger.sendCommand(method, params)
    signal.throwIfAborted()
    return value
  }
}
