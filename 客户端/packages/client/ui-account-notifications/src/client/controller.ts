/** One account's notification list, localized content, polling, and independent interaction reports. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AccountNotification, AccountNotificationBatch, AccountNotificationEvent, AccountNotificationId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { NotificationState } from '../types.ts'

interface NotificationReader {
  readonly pollIntervalMs: () => number
  read(language: string): Promise<AccountNotificationBatch | null>
  content(id: AccountNotificationId, language: string): Promise<AccountNotification | null>
  report(id: AccountNotificationId, event: AccountNotificationEvent): Promise<boolean>
}
interface Poll { readonly abort: AbortController; timer?: ReturnType<typeof setTimeout>; intervalMs?: number }
interface Lifecycle {
  readonly abort: AbortController
  readonly shown: Set<AccountNotificationId>
  poll?: Poll
  content?: AbortController
  expiry?: ReturnType<typeof setTimeout>
}

/** Server acceptance never closes a notice; only explicit dismissal, expiry, or account cleanup removes it. */
export class NotificationController {
  private readonly state = createSnapshotStore<NotificationState>({ status: 'unavailable', notices: [] })
  /** Stable read-only snapshot source for the renderer. */
  readonly source = { getSnapshot: () => this.state.getSnapshot(), subscribe: (listener: () => void) => this.state.subscribe(listener) }
  private lifecycle: Lifecycle | undefined
  private language = 'en'

  /** @param reader - generated account API callbacks and deployment polling delay. */
  constructor(private readonly reader: NotificationReader) {}

  /** @param language - initial UI language. @returns after the new account's initial read settles. */
  async begin(language: string): Promise<void> {
    this.end()
    this.lifecycle = { abort: new AbortController(), shown: new Set() }
    this.language = language
    await this.refresh()
  }

  /** @param id - foreground notice that passed a visible presented frame. */
  shown(id: AccountNotificationId): void {
    this.expire()
    const scope = this.lifecycle
    if (scope === undefined || this.state.getSnapshot().notices[0]?.id !== id || scope.shown.has(id)) return
    scope.shown.add(id)
    void this.report(id, 'displayed', scope)
  }

  /** @param id - foreground notice whose business action was clicked; reporting does not close it. */
  ctaClicked(id: AccountNotificationId): void {
    this.expire()
    const scope = this.lifecycle
    if (scope !== undefined && this.state.getSnapshot().notices[0]?.id === id) void this.report(id, 'cta_clicked', scope)
  }

  /** @returns after a replacement immediate read settles; failure retains displayed cards and schedules another poll. */
  async refresh(): Promise<void> {
    const scope = this.lifecycle
    if (scope === undefined) return
    this.stopPoll(scope)
    const poll: Poll = { abort: new AbortController() }
    scope.poll = poll
    await this.read(scope, poll)
  }

  /** @param language - active UI language. @returns after existing cards' content refreshes without consuming them. */
  async setLocale(language: string): Promise<void> {
    if (language === this.language) return
    this.language = language
    await this.refreshContent()
  }

  private async refreshContent(): Promise<void> {
    const scope = this.lifecycle
    if (scope === undefined) return
    const language = this.language
    scope.content?.abort()
    const request = new AbortController()
    scope.content = request
    const signal = AbortSignal.any([scope.abort.signal, request.signal])
    const replies = await Promise.allSettled(this.state.getSnapshot().notices.map(notice => this.reader.content(notice.id, language)))
    if (signal.aborted) return
    const updates = replies.flatMap(reply => reply.status === 'fulfilled' && reply.value !== null ? [reply.value] : [])
    const notices = this.state.getSnapshot().notices.map(notice => {
      const update = updates.find(value => value.id === notice.id)
      return update === undefined ? notice : { ...notice, title: update.title, body: update.body, actions: update.actions }
    })
    this.publish({ status: replies.some(reply => reply.status === 'rejected') ? 'failed' : 'ready', notices })
  }

  /** @param id - foreground notice explicitly dismissed by the user; no displayed event is synthesized. */
  dismiss(id: AccountNotificationId): void {
    this.expire()
    const scope = this.lifecycle
    const current = this.state.getSnapshot()
    if (scope === undefined || current.notices[0]?.id !== id) return
    void this.report(id, 'dismissed', scope)
    scope.shown.delete(id)
    this.publish({ ...current, notices: current.notices.slice(1) })
  }

  /** Stop polling and ignore pending replies; account cleanup emits no dismissed event. */
  end(): void {
    const scope = this.lifecycle
    if (scope !== undefined) {
      scope.abort.abort()
      this.stopPoll(scope)
      if (scope.expiry !== undefined) clearTimeout(scope.expiry)
    }
    this.lifecycle = undefined
    this.state.set({ status: 'ready', notices: [] })
  }

  private async read(scope: Lifecycle, poll: Poll): Promise<void> {
    const signal = AbortSignal.any([scope.abort.signal, poll.abort.signal])
    const language = this.language
    this.state.set({ status: 'loading', notices: this.state.getSnapshot().notices })
    try {
      const batch = await this.reader.read(language)
      if (signal.aborted) return
      if (batch !== null) {
        poll.intervalMs = batch.nextPollAfterSeconds * 1_000
        const previous = this.state.getSnapshot().notices
        const candidates = batch.notifications.map(notice => {
          const held = language !== this.language ? previous.find(value => value.id === notice.id) : undefined
          return held === undefined ? notice : { ...notice, title: held.title, body: held.body, actions: held.actions }
        })
        const foreground = previous[0]
        const retained = foreground !== undefined && scope.shown.has(foreground.id)
          ? candidates.find(notice => notice.id === foreground.id) ?? foreground : undefined
        this.publish({ status: 'ready', notices: retained === undefined ? candidates
          : [retained, ...candidates.filter(notice => notice.id !== retained.id)] })
        if (language !== this.language) await this.refreshContent()
      } else this.publish({ status: 'ready', notices: this.state.getSnapshot().notices })
    } catch (_readFailure) {
      if (!signal.aborted) this.publish({ status: 'failed', notices: this.state.getSnapshot().notices })
    }
    if (!signal.aborted) poll.timer = setTimeout(() => { void this.read(scope, poll) }, poll.intervalMs ?? this.reader.pollIntervalMs())
  }

  private async report(id: AccountNotificationId, event: AccountNotificationEvent, scope: Lifecycle): Promise<void> {
    try { await this.reader.report(id, event) } catch (_unconfirmedEvent) {
      if (!scope.abort.signal.aborted) console.error('[account-notifications] interaction report failed; no automatic retry', { event })
    }
  }

  private stopPoll(scope: Lifecycle): void {
    scope.poll?.abort.abort()
    if (scope.poll?.timer !== undefined) clearTimeout(scope.poll.timer)
    delete scope.poll
  }

  private expire(): void {
    const state = this.state.getSnapshot()
    if (state.notices.some(notice => !liveNotice(notice))) this.publish(state)
  }

  private publish(state: NotificationState): void {
    const notices = state.notices.filter(liveNotice)
    this.state.set({ ...state, notices })
    const scope = this.lifecycle
    if (scope === undefined) return
    if (scope.expiry !== undefined) clearTimeout(scope.expiry)
    const expires = notices.flatMap(notice => {
      const value = notice.displayUntil === null ? Number.NaN : Date.parse(notice.displayUntil)
      return Number.isFinite(value) ? [value] : []
    })
    if (expires.length > 0) scope.expiry = setTimeout(() => { this.expire() }, Math.min(2_147_483_647, Math.max(1, Math.min(...expires) - Date.now())))
  }
}

/** An unparsable timestamp is not evidence of expiry. */
function liveNotice(notice: AccountNotification): boolean {
  const expires = notice.displayUntil === null ? Number.NaN : Date.parse(notice.displayUntil)
  return Number.isNaN(expires) || expires > Date.now()
}
