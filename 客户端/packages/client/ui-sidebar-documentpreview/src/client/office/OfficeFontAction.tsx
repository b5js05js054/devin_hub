/** Font warning for the Office revision displayed by the document toolbar. */
import type { ReactNode } from 'react'
import type { PropsLocale, PropsRuntime, PropsStore, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { OfficeStore } from './store.ts'
import { FontNotice } from './FontNotice.tsx'

/** Office toolbar inputs share the body’s conversion result. */
export type OfficeFontActionProps = PropsRuntime<'sidebar.right.tab.document.action'>
  & PropsStore<OfficeStore> & PropsLocale<'sidebarOffice'>
  & PropsRenderSlots<'sidebar.right.tab.document.office.native.action'>

/**
 * Show optional native controls and font details for the current Office revision.
 * @param props - toolbar revision, tab reader, Office store, native action slot, and localized copy.
 * @returns Native controls until failure, plus any current converted-PDF font warning.
 */
export function OfficeFontAction({ content, useTabInfo, useStore, t, renderSlot }: OfficeFontActionProps): ReactNode {
  const { tab } = useTabInfo()
  const held = useStore(state => state.byTab[tab.id])
  const unavailable = useStore(state => state.nativeUnavailable[tab.id])
  return <>
    {content.kind === 'renderer' && unavailable !== content.revision
      && renderSlot('sidebar.right.tab.document.office.native.action', { content }, { hookContext: useTabInfo })}
    {content.kind === 'renderer' && held?.revision === content.revision && held.file !== undefined
      && 'missingFonts' in held.file && <FontNotice key={content.revision} fonts={held.file.missingFonts} t={t} />}
  </>
}
