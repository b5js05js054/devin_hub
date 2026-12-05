/** Local development evidence sent only to the window that owns the selected guest. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identifies one explicit attachment to one document. */
export type DebugGrant = Branded<'LocalTabDebugGrant'>
/** Protocol capabilities reported independently by the selected carrier. */
export type DebugFeature = 'console' | 'errors' | 'network' | 'screenshot' | 'performance' | 'sourceMap' | 'breakpoints' | 'pause'
/** Evidence rows contain only protocol classifications and bounded numeric facts. */
export type DebugEvent = { seq: number } & (
  | { kind: 'console'; level: string; arguments: number }
  | { kind: 'error'; category: string; line: number }
  | { kind: 'network'; status: number; resource: string; site: 'local' | 'external' })
/** Numbered scripts and original files keep full source URLs private. */
export interface DebugScript { id: number; lines: number; map: 'none' | 'inline' | 'external' | 'unsupported' }
/** One-based generated and optional original coordinates. */
export interface DebugPosition { script: number; line: number; column: number; original?: { source: number; line: number; column: number } }
/** In-memory evidence for the current attachment. */
export interface LocalDebugCard {
  grant: DebugGrant
  origin: string
  capabilities: Record<DebugFeature, boolean>
  events: DebugEvent[]
  scripts: DebugScript[]
  breakpoint: DebugPosition | null
  paused: DebugPosition | null
  metrics?: Partial<Record<'Nodes' | 'LayoutCount' | 'ScriptDuration' | 'TaskDuration', number>>
  screenshot?: { dataUrl: string; afterEvent: number }
}
/** User gestures accepted over the lease-scoped desktop IPC. */
export type LocalDebugRequest = { action: 'attach'; expectedUrl: string; ownProject: true }
  | { action: 'read' | 'screenshot' | 'performance' | 'pause' | 'resume' | 'removeBreakpoint' | 'detach'; grant: DebugGrant }
  | { action: 'breakpoint'; grant: DebugGrant; script: number; line: number }
/** Sanitized control outcome. An unknown action outcome requires user inspection. */
export type LocalDebugReply = { ok: true; card: LocalDebugCard | null }
  | { ok: false; reason: 'expired' | 'unavailable' | 'local-only' | 'invalid' | 'busy' | 'unknown' }
