/** One-based UTF-16 file location; a supplied end is exclusive. */
export interface IdeLocation {
  readonly path: string
  readonly line: number
  readonly column: number
  readonly endLine?: number
  readonly endColumn?: number
}

/** Content-free editor view persisted for a tab, never a Monaco model or draft. */
export interface IdeView {
  readonly line: number
  readonly column: number
  readonly scrollTop: number
  readonly scrollLeft: number
}

/** The editor data and navigation supplied to independent IDE tools. */
export interface IdeAuxiliaryOwner {
  /** Current workspace drafts and their explicit edit action. */
  readonly languageEditor?: import('./auxiliary/LanguageTools/drafts.ts').LanguageEditorOwner
  readonly path: string | undefined
  readonly cursor: { readonly line: number; readonly column: number } | undefined
  readonly dirty: boolean
  readonly openLocation: (location: IdeLocation) => void
}

/** Bounded snapshot from the current editable model, not from disk. */
export type IdeSelection =
  | { readonly kind: 'selected'; readonly path: string; readonly startLine: number; readonly startColumn: number; readonly endLine: number; readonly endColumn: number; readonly text: string }
  | { readonly kind: 'empty'; readonly path: string; readonly line: number; readonly column: number }
  | { readonly kind: 'too-large'; readonly path: string }
