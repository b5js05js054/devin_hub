/** Page media-query answers and device class, shared through the Slot renderer. */
import { Service, type Context } from '@deepseek-ai/cordis'
import type { HostObservable, RootStandardSourceContribution } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Readiness dependency for the page media-query and device props. */
    uiResponsive: UiResponsiveService
  }
}
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface GlobalStandardProps {
    /**
     * Read a page media query and rerender when its answer changes. Style-only differences belong in CSS.
     * @param query - CSS media query for structural or behavioral choices.
     * @returns whether the query currently matches.
     */
    useMediaQuery: (query: string) => boolean
    /** @returns whether this page identifies as an iOS or Android phone/tablet, independent of viewport width. */
    useMobile: () => boolean
  }
}

/** Publishes responsive props for every Slot scope; the service owns no persistent data. */
export default class UiResponsiveService extends Service {
  static inject = ['slots']

  constructor(ctx: Context) {
    super(ctx, 'uiResponsive')
    const sources = new Map<string, HostObservable<boolean>>()
    const mediaQuery = (query: string): HostObservable<boolean> => {
      let source = sources.get(query)
      if (source === undefined) {
        const list = window.matchMedia(query)
        source = {
          getSnapshot: () => list.matches,
          subscribe: listener => {
            list.addEventListener('change', listener)
            return () => { list.removeEventListener('change', listener) }
          },
        }
        sources.set(query, source)
      }
      return source
    }
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    ctx.slots.provideRoot({
      keyedHooks: { mediaQuery }, props: { useMobile: () => mobile },
    } satisfies RootStandardSourceContribution)
  }
}
