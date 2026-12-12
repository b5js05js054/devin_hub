/** Narrow callbacks injected into native view components; the plugin retains every service instance. */
import type { OfficeConnection, OfficeViewEvent } from './connection.ts'

/** Document/view operations without exposing Remote or service state to components. */
export interface OfficeViewActions {
  readonly openNative: OfficeConnection['open']
  readonly documentActions: OfficeConnection['document']
  readonly paintNative: OfficeConnection['requestFrame']
  readonly ownNativeView: OfficeConnection['ownView']
  readonly releaseNative: OfficeConnection['release']
  readonly recoverNative: OfficeConnection['recover']
  readonly nativeSession: OfficeConnection['frameForwardingSession']
  readonly staleViewport: OfficeConnection['engineViewportStale']
  readonly frameExpired: OfficeConnection['frameWaitExpired']
  readonly renderingStop: OfficeConnection['renderStop']
  /** Bind engine callbacks for the view lifetime. @param listener - Native event consumer. @returns Subscription disposer. */
  readonly observeNative: (listener: (event: OfficeViewEvent) => void) => () => void
}
