/**
 * Wire types of the `workspaceFiles` Remote namespace. Types only: generated
 * Remote clients consume this module without Host runtime code.
 *
 * Two path vocabularies leave here, and each method uses exactly one:
 *
 * - `read`, `readBytes`, `stat`, and `changes` name a file by its absolute path in the
 *   filesystem's execution world, because their consumer is the Client
 *   resource system, whose `dsh-resource://file/session/<id>/<path>` address carries that
 *   same path.
 * - `list` speaks workspace paths — the same syntax its `path` argument accepts —
 *   because its consumer is a tree rooted at the workspace root.
 *
 * @module @deepseek-ai/dsh-api-workspace-files/types
 */

// Import the protocol module so the declaration at the end of this file
// augments its error map rather than defining an unrelated ambient module.
import type {} from '@deepseek-ai/dsh-typert-protocol'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Single-use confirmation of one Host-produced preview for one Session. */
export type CheckpointToken = Branded<'CheckpointToken'>

/** One retained turn start, identified by its change announcement. */
export interface CheckpointSummary {
  readonly seq: number
  readonly turn: number
  readonly time: number
  readonly files: number
}

/** A file's proposed change or its actual outcome. Sizes include exact UTF-8 line endings. */
export interface CheckpointImpact {
  readonly path: string
  readonly action: 'restore' | 'unchanged' | 'conflict' | 'unsupported' | 'failed' | 'denied' | 'restored' | 'skipped'
  readonly writer?: SessionId
  readonly currentBytes?: number
  readonly targetBytes?: number
}

/** Preview of all recorded files affected from the selected turn onward. Only an applicable preview carries a token. */
export interface CheckpointPreview {
  readonly seq: number
  readonly files: readonly CheckpointImpact[]
  readonly incomplete: boolean
  readonly token?: CheckpointToken
}

/** Per-file result of the last confirmation, retained while this Host serves the Session. */
export interface CheckpointResult {
  readonly seq: number
  readonly status: 'applied' | 'blocked' | 'partial'
  readonly files: readonly CheckpointImpact[]
}

/** Newest available turn first and the most recent restore outcome. */
export interface CheckpointHistory {
  readonly available: boolean
  readonly checkpoints: readonly CheckpointSummary[]
  readonly lastResult?: CheckpointResult
}

/** Identity and freshness of one workspace file, without its content. */
/** The entry a create or rename produced, in the same absolute form as {@link WorkspaceFileStat.absolutePath}. */
export interface WorkspaceEntryResult {
  readonly absolutePath: string
}

export interface WorkspaceFileStat {
  /**
   * Absolute path of the file in the filesystem's execution world, symlinks
   * resolved: `/`-separated on POSIX, drive-rooted with the platform separator
   * on Windows. What a `dsh-resource://file/absolute/…` address carries, and
   * what a `dsh-resource://file/session/<sessionId>/…` address's
   * workspace-relative path resolves to against that Session's root.
   */
  readonly absolutePath: string
  /** Opaque freshness token at the time of the stat; never parsed. */
  readonly version: string
  /** Byte size of the complete file, when the backend reports it. */
  readonly bytes?: number
}

/**
 * The line window one `read` returns. Lines are 1-based and end at `\n`; a
 * final `\n` terminates the last line rather than starting an empty one.
 */
export interface WorkspaceFileRange {
  /** First line of the page. Defaults to 1. */
  readonly offset?: number
  /** Largest number of lines on the page. Defaults to, and may not exceed, the configured `maxLines`. */
  readonly limit?: number
}

/** One page of a workspace text file as a Client reads it. */
export interface WorkspaceFileText extends WorkspaceFileStat {
  /** First line of the page, as requested. */
  readonly offset: number
  /**
   * The page's lines joined by `\n`, without a terminator after the last one.
   * Empty for a page past the file's last line and for a page holding one
   * empty line; `lines` tells them apart.
   */
  readonly text: string
  /** How many lines the page holds; `0` when `offset` lies past the file's last line. */
  readonly lines: number
  /** Whether the page includes the file's last line. */
  readonly eof: boolean
}

/** The byte window one `readBytes` returns. Offsets are 0-based. */
export interface WorkspaceByteRange {
  /** First byte of the window. Defaults to 0. */
  readonly offset?: number
  /** Largest number of bytes in the window. Defaults to, and may not exceed, the configured `maxBytes`. */
  readonly length?: number
}

/** Target resolution and optional byte range for one binary file read. */
export interface WorkspaceByteReadOptions {
  /** Byte window; omit to read the complete file under the configured `maxFileBytes` cap. */
  readonly range?: WorkspaceByteRange
  /** Base file, absolute or workspace-relative; resolve the relative target from its directory. */
  readonly baseFile?: string
}

/**
 * One byte window of a workspace file as a Client reads it: raw bytes, no text
 * decoding and no binary rejection. `bytes` is the complete file's size.
 */
export interface WorkspaceFileBytes<Data extends Uint8Array = Uint8Array> extends WorkspaceFileStat {
  /** First byte of the window, as requested. */
  readonly offset: number
  /** Native file bytes; empty at or past EOF. */
  readonly data: Data
  /** Whether the window includes the file's last byte. */
  readonly eof: boolean
}

/** One direct child of a listed workspace directory. */
export interface WorkspaceDirectoryEntry {
  /** Basename inside the listed directory. */
  readonly name: string
  /**
   * What the child resolves to. A symlink reports the type of its destination,
   * and `other` covers everything that is neither a regular file nor a
   * directory; `read` still refuses a symlink, so `file` here is a listing fact,
   * not a promise that the content is readable.
   */
  readonly type: 'file' | 'directory' | 'other'
  /** Byte size, present only for a regular file whose backend reports it. */
  readonly size?: number
}

/** Direct children of one workspace directory. */
export interface WorkspaceDirectoryListing {
  /**
   * The listed directory as a workspace path, relative to the workspace root
   * and empty for the root itself. A child's path is this value joined with
   * {@link WorkspaceDirectoryEntry.name} by `/`.
   */
  readonly path: string
  /**
   * Direct children in the backend's stable name order, cut to the configured
   * entry cap. Presentation order is the caller's choice.
   */
  readonly entries: readonly WorkspaceDirectoryEntry[]
  /** Whether the entry cap dropped children from {@link entries}. */
  readonly truncated: boolean
}

/** Bounded filename or literal text discovery within a Session workspace. */
export interface WorkspaceSearchRequest {
  /** Literal, non-empty text; never interpreted as a regular expression. */
  readonly query: string
  /** Match basenames or lines of text files. */
  readonly kind: 'files' | 'content'
  /** Fold case while matching. Defaults to true for filenames and false for content. */
  readonly ignoreCase?: boolean
  /** Maximum matches, default 100 and at most 200. */
  readonly limit?: number
}

/** One filename or text-line match. Lines and columns are 1-based. */
export interface WorkspaceSearchMatch {
  readonly absolutePath: string
  /** `/`-joined path relative to the workspace. */
  readonly path: string
  readonly line?: number
  readonly column?: number
  readonly text?: string
}

/** Results are capped and exclude generated/dependency directories and directory links. */
export interface WorkspaceSearchResult {
  readonly matches: readonly WorkspaceSearchMatch[]
  /** Whether the result or traversal bound omitted possible matches. */
  readonly truncated: boolean
}

/**
 * Current target metadata after a filesystem invalidation. File consumers may
 * ignore an already known version; directory consumers relist on every frame
 * because a child's metadata can change without changing the directory version.
 */
export type WorkspaceFileChange =
  | {
    /** Absolute target path, in the same form as {@link WorkspaceFileStat.absolutePath}. */
    readonly absolutePath: string
    /** Opaque freshness token from the current stat; never parsed. */
    readonly version: string
  }
  | {
    /** Absolute target path, in the same form as {@link WorkspaceFileStat.absolutePath}. */
    readonly absolutePath: string
    /** The target was observed to be gone. */
    readonly absent: true
  }

/**
 * One frame of a workspace file watch generation. `ready` confirms that the
 * Host has initialized the target watcher; queued and live invalidations
 * follow as `change` frames with current target metadata.
 */
export type WorkspaceFileWatchFrame =
  | { readonly kind: 'ready' }
  | { readonly kind: 'change'; readonly change: WorkspaceFileChange }

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A live Session closed or was replaced during path resolution. */
    'workspace-file/session-changed': { readonly path: string }
    /** The Session's current sandbox policy refuses the confirmed restore. */
    'workspace-checkpoint/denied': Record<string, never>
    /** The filesystem provider cannot initialize a watch for this target. */
    'workspace-file/watch-unsupported': { readonly path: string }
    /** No entry exists at that path inside the workspace. */
    'workspace-file/not-found': { readonly path: string }
    /** The directory listing or watch path resolves outside the Session's workspace root. */
    'workspace-file/outside-workspace': { readonly path: string }
    /** The requested page exceeds the configured byte cap; nothing is returned. */
    'workspace-file/too-large': { readonly path: string; readonly limit: number }
    /** The content read so far is not decodable UTF-8 text, or the page carries NUL bytes. */
    'workspace-file/not-text': { readonly path: string }
    /** The file's current version differs from the one the writer last read; nothing was written. */
    'workspace-file/stale-version': { readonly path: string }
    /** The path is not a regular file, so it has no text to read. */
    'workspace-file/not-regular-file': {
      readonly path: string
      readonly kind: 'directory' | 'symlink' | 'other'
    }
    /** The path is not a directory, so it has no children to list. */
    'workspace-file/not-directory': {
      readonly path: string
      readonly kind: 'file' | 'symlink' | 'other'
    }
  }
}
