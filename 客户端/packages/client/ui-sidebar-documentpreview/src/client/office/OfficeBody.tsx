/** Office presents retained conversion results and font notices around the shared PDF view. */
import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import type { PropsLocale, PropsRenderSlots, PropsStore, SlotHookFactory } from '@deepseek-ai/dsh-client-ui-slots'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit'
import { Button, FileTypeIcon, classifyFileType } from '@deepseek-ai/dsh-client-ui-primitives'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { DocumentBodyOwner, DocumentContent, DocumentPreviewProps } from '../document/contract.ts'
import { hostFileOf } from '../rpc.ts'
import { LoadingIndicator } from '../LoadingIndicator.tsx'
import type { OfficeLoadInjected } from './face.ts'
import type { OfficeStore } from './store.ts'
import common from '../TextPreview.module.css'
import css from './OfficeBody.module.css'

/** Read-only native presentation inputs; the owner retains fallback loading and source authorization. */
export interface OfficeNativeOwner extends DocumentBodyOwner {
  /**
   * Report an opening or rendering failure from an event or failure callback, never during render.
   * Repeated reports fall back once per tab revision; superseded and closed-tab reports are ignored.
   * Reload permits a new attempt. The callback stays stable for one tab occurrence and revision.
   */
  readonly onNativeUnavailable: () => void
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Optional native controls before the shared reload action. */
    'sidebar.right.tab.document.office.native.action': {
      kind: 'single'
      scope: 'session'
      owner: { readonly content: DocumentContent }
      hookContext: UseSidebarRightTabInfo
      inject: { hooks: { tabInfo: SlotHookFactory<'sidebar.right.tab.document', UseSidebarRightTabInfo> } }
    }
    /** Optional DOCX/XLSX/PPTX native preview; absence or reported failure uses the original format-specific viewer. */
    'sidebar.right.tab.document.office.native': {
      kind: 'single'
      scope: 'session'
      owner: OfficeNativeOwner
      hookContext: UseSidebarRightTabInfo
      inject: { hooks: { tabInfo: SlotHookFactory<'sidebar.right.tab.document', UseSidebarRightTabInfo> } }
    }
    /** Existing read-only workbook viewer supplied with original XLSX bytes. */
    'sidebar.right.tab.document.office.spreadsheet': {
      kind: 'keyed'
      scope: 'session'
      owner: DocumentBodyOwner
      hookContext: UseSidebarRightTabInfo
      inject: { hooks: { tabInfo: SlotHookFactory<'sidebar.right.tab.document', UseSidebarRightTabInfo> } }
    }
    /** PDF presentation supplied with Office-owned converted bytes. */
    'sidebar.right.tab.document.office.pdf': {
      kind: 'keyed'
      scope: 'session'
      owner: DocumentBodyOwner
      hookContext: UseSidebarRightTabInfo
      inject: { hooks: { tabInfo: SlotHookFactory<'sidebar.right.tab.document', UseSidebarRightTabInfo> } }
    }
  }
}

/** Office loading callbacks supplied by the registration's services. */
export interface OfficeBodyInjected extends OfficeLoadInjected {
  /** @param tab - owning tab. @param signal - tab lifetime, including hidden bodies. */
  readonly retainTab: (tab: TabId, signal: AbortSignal) => void
}

/** Office body inputs and its native, PDF, and workbook children. */
export type OfficeBodyProps = DocumentPreviewProps & PropsStore<OfficeStore> & OfficeBodyInjected
  & PropsLocale<'sidebarOffice'> & PropsRenderSlots<'sidebar.right.tab.document.office.pdf'
    | 'sidebar.right.tab.document.office.spreadsheet' | 'sidebar.right.tab.document.office.native'>

/**
 * Load one Office revision and preserve its result while its tab remains open.
 * @param props - Renderer loading request, tab state, fallback callbacks, and presentation slots.
 * @returns Loading or failure state, converted PDF, or the original workbook scrollport.
 */
function OfficeFallbackBody(props: OfficeBodyProps): ReactNode {
  const { tab } = props.useTabInfo()
  const { load, resourceAddress, t } = props
  const request = props.content.kind === 'renderer' ? props.content : undefined
  const revision = request?.revision
  const held = props.useStore(state => state.byTab[tab.id])
  const view = held?.revision === revision ? held : undefined
  const settled = view?.file !== undefined || view?.failure !== undefined
  // Metadata may replace callbacks without advancing the content revision.
  useEffect(() => {
    if (request === undefined || settled || tab.signal.aborted) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, tab.signal])
    load(tab.id, request.revision, hostFileOf(resourceAddress), signal, request.loaded, request.failed)
    return () => { controller.abort() }
  }, [revision, resourceAddress, tab.id, tab.signal, load, settled])
  const file = view?.file
  if (request === undefined) return null
  if (view?.failure !== undefined) {
    const { name } = pathPartsOf(resourceAddress)
    return <div className={common.empty} data-textpreview-failed={view.failure.code}>
      <FileTypeIcon kind={classifyFileType(name)} size={36} />
      <p className={common.emptyLine}>{view.failure.message}</p>
      <Button size="sm" onClick={request.reload}>{t('retry')}</Button>
    </div>
  }
  if (file === undefined) return <LoadingIndicator label={t('loading')} />
  return <div className={css.body}>
    {props.renderSlot(/\.xlsx$/i.test(hostFileOf(resourceAddress).path)
      ? 'sidebar.right.tab.document.office.spreadsheet' : 'sidebar.right.tab.document.office.pdf', {
      resourceAddress, content: { kind: 'bytes', data: file.data }, wrap: props.wrap, scrollportRef: props.scrollportRef,
      addResource: props.addResource, setResources: props.setResources,
    }, { entryKey: '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/office', hookContext: props.useTabInfo })}
  </div>
}

/**
 * Offer native Office rendering without starting a fallback read until needed.
 * @param props - Versioned document input, retained tab state, and native/fallback slots.
 * @returns Native presentation for supported sources, otherwise the original PDF or workbook viewer.
 */
export function OfficeBody(props: OfficeBodyProps): ReactNode {
  const { tab } = props.useTabInfo()
  const { actions, retainTab } = props
  const revision = props.content.kind === 'renderer' ? props.content.revision : undefined
  const current = useRef(revision)
  current.current = revision
  const unavailable = props.useStore(state => state.nativeUnavailable[tab.id])
  useEffect(() => { retainTab(tab.id, tab.signal) }, [retainTab, tab.id, tab.signal])
  const onNativeUnavailable = useCallback(() => {
    if (revision !== undefined && current.current === revision && !tab.signal.aborted) {
      actions.nativeUnavailable(tab.id, revision)
    }
  }, [actions, revision, tab.id, tab.signal])
  if (revision === undefined) return null
  const fallback = <OfficeFallbackBody {...props} />
  if (!/\.(?:docx|xlsx|pptx)$/i.test(hostFileOf(props.resourceAddress).path) || unavailable === revision) return fallback
  return props.renderSlot('sidebar.right.tab.document.office.native', {
    resourceAddress: props.resourceAddress, content: props.content, wrap: props.wrap, scrollportRef: props.scrollportRef,
    addResource: props.addResource, setResources: props.setResources, onNativeUnavailable,
  }, { hookContext: props.useTabInfo, fallback })
}
