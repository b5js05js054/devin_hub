/** Explicit update-channel changes; renderer requests never grant nightly eligibility. */
import { isDesktopUpdateChannel } from './settings-file.ts'
import type { DesktopUpdateSettings } from './update-settings.ts'
import type { DesktopUpdateCoordinator } from './update-coordinator.ts'

/** Native confirmation owned by the main process. */
export interface DesktopUpdaterHost {
  /** @returns Whether the user explicitly accepts nightly eligibility. */
  confirmNightly(): Promise<boolean>
}

/** Persists channel selections without changing the independent relay updater. */
export class DesktopUpdater {
  private selection: Promise<unknown> = Promise.resolve()
  /**
   * @param settings - Shell-owned storage.
   * @param coordinator - Existing signed updater.
   * @param host - Native confirmation.
   */
  constructor(private readonly settings: DesktopUpdateSettings, private readonly coordinator: DesktopUpdateCoordinator, private readonly host: DesktopUpdaterHost) {}

  /**
   * @param channel - Untrusted IPC selection.
   * @returns Applied, unchanged or cancelled; invalid input and unsafe persistence reject.
   */
  select(channel: unknown): Promise<'applied' | 'unchanged' | 'cancelled'> {
    if (!isDesktopUpdateChannel(channel)) return Promise.reject(new Error('desktop update: invalid channel selection'))
    const operation = this.selection.then(async () => {
      const current = await this.settings.load()
      if (current.kind === 'error') throw current.error
      let unlocked = current.unlocked
      if (channel === 'nightly' && !unlocked) {
        if (!await this.host.confirmNightly()) return 'cancelled' as const
        unlocked = true
      }
      return this.coordinator.switchChannel(channel, () => this.settings.save(channel, unlocked))
    })
    this.selection = operation.catch((error: unknown) => { void error; /* The initiating caller reports the selection failure. */ })
    return operation
  }
}
