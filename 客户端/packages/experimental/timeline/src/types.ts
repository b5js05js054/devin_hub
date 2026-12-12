/** JSON task trees and reports shared by the Host projection and browser. */

/** Status of a leaf; parent status and completion are derived from children. */
export type TaskStatus = 'pending' | 'active' | 'paused' | 'blocked' | 'done' | 'retired'
/** A saved task edit, including its reason and progress at that point. */
export interface TaskRevision { readonly at: number; readonly status: TaskStatus; readonly done: readonly [number, number]; readonly note: string; readonly details: string }
/** One complete task record in a hierarchy. */
export interface TimelineTask {
  readonly id: string; readonly parent: string | null; readonly title: string; readonly description: string
  readonly status: TaskStatus; readonly done: readonly [number, number]; readonly timeShare: number
  readonly note: string; readonly details: string; readonly history: readonly TaskRevision[]
  readonly createdAt: number; readonly updatedAt: number
}
/** One complete task tree; progress is the weighted completed fraction. */
export interface TimelineTree { readonly id: string; readonly title: string; readonly description: string; readonly tasks: readonly TimelineTask[]; readonly progress: number; readonly createdAt: number }
/** Stable reporting window admitted to the owning Agent inbox. */
export interface ReportRequest { readonly id: string; readonly intervalMs: number; readonly start: number; readonly end: number; readonly turn: number }
/** Factual summary submitted by the owning Agent. */
export interface ReportSummary { readonly progress: readonly string[]; readonly uncertainties: readonly string[]; readonly userActions: readonly string[] }
/** Settled report or an explicit incomplete interval. */
export interface TimelineReport extends ReportRequest { readonly status: 'completed' | 'incomplete'; readonly summary: ReportSummary | null; readonly createdAt: number }
/** Current published Timeline value. */
export interface TimelineView { readonly trees: readonly TimelineTree[]; readonly activeTreeId: string | null; readonly reports: readonly TimelineReport[]; readonly pendingReports: readonly ReportRequest[] }
/** Whole persisted tree snapshot; earlier omitted trees remain unchanged. */
export interface TimelineTreeRecord { readonly version: 1; readonly tree: TimelineTree; readonly callId: string }
/** Host projection keeps its view and recent idempotent tool receipts. */
export interface TimelineState { readonly view: TimelineView; readonly calls: readonly string[]; readonly inherited: number; readonly activeTurn: number | null; readonly turnStartedAt: number; readonly lastEnds: Readonly<Record<string, number>> }

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Committed task tree and idempotent tool receipt. */
    'plugin:timeline/tree': TimelineTreeRecord
    /** Reporting window admitted to the owning Agent. */
    'plugin:timeline/report-request': { readonly version: 1; readonly request: ReportRequest }
    /** Settled report retained within the configured history limit. */
    'plugin:timeline/report': { readonly version: 1; readonly report: TimelineReport; readonly maxReports: number }
  }
}
declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap { timeline: TimelineState }
  interface SessionProjectionMap { timeline: TimelineView }
}
