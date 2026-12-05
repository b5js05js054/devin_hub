/** JSON-only IDE requests and review candidates for an existing workspace. */
import type { IdeLanguagePosition, IdeLanguageRange } from '../types.ts'

/** A regular, open text buffer and its disk and editor versions. */
export interface IdeEditBuffer {
  readonly path: string
  readonly text: string
  readonly revision: number
  readonly version: string
}

/** One of the editor's explicit LSP commands. */
export type IdeEditOperation =
  | { readonly kind: 'completion'; readonly position: IdeLanguagePosition }
  | { readonly kind: 'rename'; readonly position: IdeLanguagePosition; readonly newName: string }
  | { readonly kind: 'codeActions'; readonly range: IdeLanguageRange }

/** The active buffer and related open text buffers. The Session supplies the workspace root. */
export interface IdeEditRequest {
  readonly path: string
  readonly documents: readonly IdeEditBuffer[]
  readonly operation: IdeEditOperation
}

/** The precise UTF-16 replacement and text removed from the snapshot. */
export interface IdeEditReplacement {
  readonly start: number
  readonly end: number
  readonly newText: string
  readonly range: IdeLanguageRange
}

/** One candidate with all of its required document changes. */
export interface IdeEditChoice {
  readonly title: string
  readonly files: readonly { readonly path: string; readonly edits: readonly IdeEditReplacement[] }[]
}

/** Exact preimages shared by the candidates. A null revision denotes a previously closed file. */
export interface IdeEditBase {
  readonly path: string
  readonly text: string
  readonly version: string
  readonly revision: number | null
}

/** Bounded, unapplied candidates. Each candidate is individually complete. */
export interface IdeEditResult {
  readonly documents: readonly IdeEditBase[]
  readonly choices: readonly IdeEditChoice[]
  readonly incomplete: boolean
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'ide-language/conflict': { readonly path: string }
    'ide-language/unsupported': {}
  }
}
