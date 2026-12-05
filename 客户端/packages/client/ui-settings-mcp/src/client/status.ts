/** Connection status is refreshed while the settings page has readers. */
import type { McpConnectionView } from '@deepseek-ai/dsh-mcp-client/types'

/** Shared reader used by the renderer's status hook and explicit refresh actions. */
export class ConnectionStatus {
  private snapshot: { view?: McpConnectionView; failed: boolean } = { failed: false }
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private sequence = 0
  constructor(private readonly read: () => Promise<McpConnectionView>) {}

  /** Return the stable snapshot consumed by the slot reader. */
  getSnapshot = () => this.snapshot
  /** Refresh while readers are mounted and invalidate outstanding reads on final release. */
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    if (this.listeners.size === 1) void this.refresh()
    return () => {
      this.listeners.delete(notify)
      if (!this.listeners.size) { clearTimeout(this.timer); this.sequence++; this.snapshot = { failed: false } }
    }
  }

  /** Read the public Host status and publish it only if this is still the newest request. */
  refresh = async () => {
    clearTimeout(this.timer)
    const sequence = ++this.sequence
    const publish = (snapshot: typeof this.snapshot) => {
      if (sequence !== this.sequence || !this.listeners.size) return
      if (JSON.stringify(snapshot) !== JSON.stringify(this.snapshot)) {
        this.snapshot = snapshot
        for (const notify of this.listeners) notify()
      }
      this.timer = setTimeout(() => { void this.refresh() }, 1000)
    }
    try { publish({ view: await this.read(), failed: false }) }
    catch { publish({ failed: true }) }
  }
}
