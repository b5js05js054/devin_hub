/** Browser-safe wire declarations for the independent read-only IDE Host services. */
import type {} from '@deepseek-ai/dsh-typert-protocol'
export type * from './language-edit/types.ts'

/** One changed workspace path; status characters follow Git porcelain v1. */
export interface IdeGitEntry {
  /** Slash-joined workspace-relative path, never a repository-external path. */
  readonly path: string
  /** Index change character; a space means unchanged. */
  readonly indexStatus: string
  /** Worktree change character; a space means unchanged. */
  readonly worktreeStatus: string
  /** Whether Git reports this path as untracked. */
  readonly untracked: boolean
}

/** Bounded workspace-only status; branch is null for detached HEAD. */
export interface IdeGitStatus {
  readonly branch: string | null
  readonly detached: boolean
  readonly entries: readonly IdeGitEntry[]
  /** Entries were omitted by the configured item or complete-result byte cap. */
  readonly truncated: boolean
}

/** A bounded patch for one literal workspace path, without binary payloads. */
export interface IdeGitDiff {
  readonly path: string
  readonly staged: boolean
  /** Binary differences carry an empty patch; untracked files have an empty text patch. */
  readonly kind: 'text' | 'binary'
  readonly patch: string
}

/** Owner-selected input for a single Git review. Paths are literal and workspace-relative. */
export type GitReviewRequest =
  | { readonly kind: 'stage'; readonly paths: readonly string[] }
  | { readonly kind: 'commit'; readonly paths: readonly string[]; readonly message: string }
  | { readonly kind: 'create-branch'; readonly branch: string }
  | { readonly kind: 'switch-branch'; readonly branch: string }

/** Complete review of saved Git state. The Host retains the input behind a one-use id. */
export interface GitReviewPreview {
  readonly id: string
  readonly operation: GitReviewRequest
  readonly workspace: string
  readonly branch: string
  readonly head: string | null
  readonly targetHead: string | null
  readonly author: string | null
  readonly paths: readonly string[]
  readonly patch: string
}

/** Confirmed operation. A commit result includes the OID actually published. */
export interface GitReviewReceipt {
  readonly kind: GitReviewRequest['kind']
  readonly commit: string | null
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'ide-git/review-expired': {}
    'ide-git/review-stale': {}
    'ide-git/review-blocked': { readonly reason: string }
  }
}

/** Saved-document cursor in zero-based UTF-16 coordinates, as in LSP. */
export interface IdeLanguagePosition {
  readonly line: number
  readonly character: number
}

/** Saved-document selection in zero-based UTF-16 coordinates. */
export interface IdeLanguageRange {
  readonly start: IdeLanguagePosition
  readonly end: IdeLanguagePosition
}

/** One saved-file diagnostic returned by the existing provider. */
export interface IdeLanguageDiagnostic {
  readonly range: IdeLanguageRange
  readonly severity: 'error' | 'warning' | 'information' | 'hint'
  readonly message: string
  readonly source?: string
  readonly code?: string
}

/** A local, canonical workspace file and its zero-based UTF-16 selection. */
export interface IdeLanguageLocation {
  readonly absolutePath: string
  readonly range: IdeLanguageRange
}

/** Workspace-local saved-file locations, bounded by count and complete-result bytes. */
export interface IdeLanguageLocations {
  readonly locations: readonly IdeLanguageLocation[]
  /** Locations were omitted because they were outside the workspace or exceeded configured caps. */
  readonly truncated: boolean
}

/** Saved-file diagnostics, retaining the provider's error severity, message, code and source. */
export interface IdeLanguageDiagnostics {
  readonly diagnostics: readonly IdeLanguageDiagnostic[]
  /** Diagnostics were omitted by the configured item or complete-result byte cap. */
  readonly truncated: boolean
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The trusted Session policy cannot be resolved without a live Session. Nothing was launched. */
    'ide-git/session-unavailable': {}
    /** Executable lookup could not find Git in the subprocess execution world. */
    'ide-git/unavailable': {}
    /** The workspace is not inside a non-bare Git worktree. */
    'ide-git/not-repository': {}
    /** Filesystem, process, or confinement access was refused. No unconfined retry is attempted. */
    'ide-host/denied': { readonly sourceCode: string }
    /** A path or returned URI is outside the canonical Session workspace. */
    'ide-host/outside-workspace': { readonly path: string }
    /** The requested saved file does not exist. */
    'ide-host/not-found': { readonly path: string }
    /** A query requires a regular saved file, not a symlink, directory or special file. */
    'ide-host/not-file': { readonly path: string }
    /** A subprocess, patch, document or complete result exceeded its configured byte cap. */
    'ide-host/too-large': { readonly limit: number }
    /** A complete operation deadline elapsed; owned work has been cancelled and joined. */
    'ide-host/timeout': { readonly timeoutMs: number }
    /** The command failed, or its result was malformed. Output is not returned as a partial success. */
    'ide-git/failed': { readonly sourceCode: string }
    /** No LSP service or provider is available for this saved file. */
    'ide-language/unavailable': { readonly sourceCode: string }
    /** The existing provider refused or failed the query; its stable code is preserved. */
    'ide-language/failed': { readonly sourceCode: string }
    /** Reading or resolving workspace files failed for a reason other than access denial. */
    'ide-host/io': { readonly sourceCode: string }
  }
}
