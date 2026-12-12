/** Atomic literal quote stored independently of the editable surrounding text. */
import type { JSX } from 'react'
import { createCommand, DecoratorNode, type LexicalEditor, type EditorConfig, type LexicalNode, type NodeKey, type SerializedLexicalNode, type Spread } from 'lexical'
import { QuotePreview } from '../../QuotePreview.tsx'
import type { QuoteSummary } from '../../contract/draft-editor.ts'
import { formatQuoteText } from '../../contract/quote-text.ts'

/** Serialized editor quote; browser draft persistence uses DraftQuote instead. */
export type SerializedQuoteNode = Spread<{ text: string; summary?: QuoteSummary }, SerializedLexicalNode>

/** Remove one editor quote by its local node identity. */
export const REMOVE_QUOTE_COMMAND = createCommand<NodeKey>('REMOVE_QUOTE_COMMAND')

/** An inline, non-editable quote with its complete original text. */
export class QuoteNode extends DecoratorNode<JSX.Element> {
  __removeLabel = ''
  __text: string
  __summary: QuoteSummary | undefined

  /** Lexical node registry tag. */
  static override getType(): string { return 'quote' }
  /** @param node - original node. @returns identity-preserving writable copy. */
  static override clone(node: QuoteNode): QuoteNode {
    const clone = new QuoteNode(node.__text, node.__summary, node.__key)
    clone.__removeLabel = node.__removeLabel
    return clone
  }
  /** @param json - serialized editor node. @returns newly identified quote. */
  static override importJSON(json: SerializedQuoteNode): QuoteNode { return new QuoteNode(json.text, json.summary) }
  /** @param text - literal excerpt. @param summary - optional readable display. @param key - cloning identity. */
  constructor(text: string, summary?: QuoteSummary, key?: NodeKey) {
    super(key)
    this.__text = text
    this.__summary = summary
  }
  /** Serialize content, excluding runtime presentation. */
  override exportJSON(): SerializedQuoteNode {
    return { ...super.exportJSON(), type: 'quote', version: 1, text: this.__text,
      ...(this.__summary === undefined ? {} : { summary: this.__summary }) }
  }
  /** Mount the atomic inline host. */
  override createDOM(_config: EditorConfig): HTMLElement {
    const element = document.createElement('span')
    element.setAttribute('data-composer-quote', '')
    element.setAttribute('contenteditable', 'false')
    return element
  }
  /** Reuse the host element. */
  override updateDOM(): boolean { return false }
  /** Quote shares a line with ordinary draft text. */
  override isInline(): boolean { return true }
  /** Arrow keys cross the complete quote. */
  override isKeyboardSelectable(): boolean { return false }
  /** Clipboard and draft text retain the Markdown excerpt. */
  override getTextContent(): string { return formatQuoteText(this.__text) }
  /** Literal excerpt for semantic draft export. */
  getQuoteText(): string { return this.getLatest().__text }
  /** Optional owner-supplied readable presentation. */
  getQuoteSummary(): QuoteSummary | undefined { return this.getLatest().__summary }
  /** Update non-persisted localized chrome. */
  setRemoveLabel(label: string): void {
    if (this.getLatest().__removeLabel !== label) this.getWritable().__removeLabel = label
  }
  /** Render the shared preview and whole-atom removal control. */
  override decorate(editor: LexicalEditor): JSX.Element {
    return <QuotePreview text={this.__text} summary={this.__summary}
      removal={{ label: this.__removeLabel, onRemove: () => { editor.dispatchCommand(REMOVE_QUOTE_COMMAND, this.__key) } }} />
  }
}

/** @param node - editor node. @returns whether it is an atomic quote. */
export function $isQuoteNode(node: LexicalNode | null | undefined): node is QuoteNode { return node instanceof QuoteNode }
