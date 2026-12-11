/** Acknowledge Host completions displayed by the active Conversation. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'

/**
 * Confirm an ordinary Session's exact published completion after a frame in the visible main Conversation.
 * @param ctx - Workspace plugin context, which owns the retained main view and layout selection.
 */
export function installReadingAcknowledgement(ctx: Context): void {
  const sessions = ctx.sessions
  const reading = sessions.reading
  if (reading === undefined || typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return
  const panelInfo = ctx.layout.panelInfo
  ctx.effect(() => {
    const lifetime = new AbortController()
    let binding: SessionBinding | undefined
    let unsubscribe = (): void => {}
    let frame: number | undefined
    let attempted: SessionSeq | undefined
    const visible = (): boolean => document.visibilityState === 'visible' && document.hasFocus()
      && panelInfo.getSnapshot().activePanelId === null

    const schedule = (): void => {
      if (lifetime.signal.aborted || frame !== undefined || !visible()) return
      const current = binding
      if (current === undefined) return
      const { phase, records } = reading.state.getSnapshot()
      if (phase !== 'ready') {
        attempted = undefined
        return
      }
      const record = records.get(current.sessionId)
      if (record === undefined) return
      const seq = record.completedSeq
      if (seq === null || seq === record.readSeq || seq === attempted) return
      const loaded = current.session.getSnapshot()
      if (loaded.openState !== 'open' || loaded.removed || loaded.completedSeq !== seq) return
      // Conversation publication can itself schedule a frame while processing the journal update.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = undefined
          const state = reading.state.getSnapshot()
          const latest = state.records.get(current.sessionId)
          const value = current.session.getSnapshot()
          if (lifetime.signal.aborted || binding !== current || !visible() || state.phase !== 'ready'
            || latest?.completedSeq !== seq || latest.readSeq === seq || value.openState !== 'open'
            || value.removed || value.completedSeq !== seq) {
            schedule()
            return
          }
          attempted = seq
          void reading.mark({ sessionId: current.sessionId, action: { kind: 'acknowledge', completedSeq: seq } }, lifetime.signal)
            .catch((error: unknown) => {
              if (lifetime.signal.aborted) return
              if (binding === current && attempted === seq) attempted = undefined
              ctx.logger.warn('Session reading acknowledgement failed:', error)
            })
        })
      })
    }
    const update = (): void => {
      const main = Object.values(sessions.list.getSnapshot().byId).find(row => (row.retainedBy.mainView ?? 0) > 0)
      const next = main === undefined ? undefined : sessions.binding(main.id)
      if (next !== binding) {
        unsubscribe()
        binding = next
        attempted = undefined
        unsubscribe = next?.session.subscribe(schedule) ?? (() => {})
      }
      schedule()
    }
    const readingChanged = (): void => {
      if (reading.state.getSnapshot().phase !== 'ready') attempted = undefined
      schedule()
    }
    const stopList = sessions.list.subscribe(update)
    const stopReading = reading.state.subscribe(readingChanged)
    const stopPanel = panelInfo.subscribe(schedule)
    document.addEventListener('visibilitychange', schedule)
    window.addEventListener('focus', schedule)
    update()
    return () => {
      lifetime.abort()
      stopList()
      stopReading()
      stopPanel()
      unsubscribe()
      document.removeEventListener('visibilitychange', schedule)
      window.removeEventListener('focus', schedule)
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, 'ui-workspace: visible Session reading acknowledgement')
}
