/** Read-only proposals for explicit IDE edits. All positions are zero-based UTF-16. */
import type { LspPosition, LspRange } from './types.ts'

/** One editor buffer synchronized for the duration of a single request. */
export interface LspEditDocument {
  readonly path: string
  readonly text: string
  readonly revision: number
}

/** IDE gestures with a typed method and explicit cursor or selection. */
export type LspEditOperation =
  | { readonly kind: 'rename'; readonly position: LspPosition; readonly newName: string }
  | { readonly kind: 'completion'; readonly position: LspPosition }
  | { readonly kind: 'codeActions'; readonly range: LspRange }

/** Existing canonical workspace, active document and current local buffer snapshots. */
export interface LspEditRequest {
  readonly workspaceRoot: string
  readonly filePath: string
  readonly documents: readonly LspEditDocument[]
  readonly operation: LspEditOperation
}

/** Replacement against the synchronized text. Half-open UTF-16 range. */
export interface LspTextEdit {
  readonly range: LspRange
  readonly newText: string
}

/** Edits to one URI. A synchronized document carries its revision. A null version requests discovery of an unopened target. */
export interface LspDocumentEdits {
  readonly uri: string
  readonly version: number | null
  readonly edits: readonly LspTextEdit[]
}

/** A whole choice is previewed and accepted together. */
export interface LspEditChoice {
  readonly title: string
  readonly changes: readonly LspDocumentEdits[]
}

/** Normalized candidates. Unsupported command-only and resource operations are omitted. */
export interface LspEditResult {
  readonly choices: readonly LspEditChoice[]
  readonly incomplete: boolean
}
