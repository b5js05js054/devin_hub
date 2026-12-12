/** Complete image bytes rendered in a shared zoom viewport. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import type { PreviewImageDrag, PreviewImageDragSource } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { FileDragService } from '@deepseek-ai/dsh-client-ui-file-drag/types'
import type { ContextMenuBindings } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { NativeImageExport } from './NativeImageExport.tsx'
import { IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderFactories, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ReviewArtifact } from '@deepseek-ai/dsh-client-ui-deliverables/types'
import { parseFileAddress, pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { DocumentPreviewProps } from '../document/contract.ts'
import { LoadingIndicator } from '../LoadingIndicator.tsx'
import { hostFileOf, type ReadDocumentBytes, type SessionFile } from '../rpc.ts'
import { CopyImage } from './CopyImage.tsx'
import { ZoomViewport, zoomSurfaceClass } from '../zoom/ZoomViewport.tsx'
import { DEFAULT_ZOOM, type ZoomInjected, type ZoomStore } from '../zoom/store.ts'
import type { ZoomLabels, ZoomPreference } from '../zoom/types.ts'
import type {} from './locales.ts'
import css from './ImageBody.module.css'

const IMAGE_MEDIA_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
} as const

type ImageMediaType = typeof IMAGE_MEDIA_TYPES[keyof typeof IMAGE_MEDIA_TYPES]

const PROMPT_IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

// The browser may decode an image whose bytes disagree with its filename.
function matchesRasterType(data: Uint8Array, mediaType: ImageMediaType): boolean {
  const header = (start: number, end: number): string => String.fromCharCode(...data.subarray(start, end))
  switch (mediaType) {
    case 'image/png': return header(0, 8) === '\x89PNG\r\n\x1a\n'
    case 'image/jpeg': return header(0, 3) === '\xff\xd8\xff'
    case 'image/gif': return header(0, 6) === 'GIF87a' || header(0, 6) === 'GIF89a'
    case 'image/webp': return header(0, 4) === 'RIFF' && header(8, 12) === 'WEBP'
    default: return false
  }
}

/** Image view retention and authorized original-file reads. */
export interface ImageInjected extends ZoomInjected {
  /** External export preparation, absent outside native Desktop. */
  readonly prepareExport?: FileDragService['prepare'] | undefined
  /** Recheck the displayed source through the same authorized complete-file reader. */
  readonly readOriginal: ReadDocumentBytes
  /**
   * @param transfer - native dragstart store.
   * @param source - this preview revision.
   * @returns the gesture lifetime, if a main composer accepted the offer.
   */
  readonly beginImageDrag?: ((transfer: DataTransfer, source: PreviewImageDragSource) => PreviewImageDrag | undefined) | undefined
}

/** Standard document props plus the image renderer's dictionary. */
export type ImageBodyProps = DocumentPreviewProps & PropsLocale<'sidebarImage'> & PropsRenderFactories & PropsStore<ZoomStore> & ImageInjected

type ImageSource =
  | {
    readonly kind: 'ready'
    readonly data: Uint8Array<ArrayBuffer>
    readonly mediaType: ImageMediaType
    readonly url: string
  }
  | { readonly kind: 'failed'; readonly data: Uint8Array<ArrayBuffer>; readonly mediaType: ImageMediaType }

/**
 * Resolve a supported filename to the media type assigned to its Blob.
 * @param path - decoded workspace file path.
 * @returns the image media type, or undefined for an unregistered suffix.
 */
export function imageMediaType(path: string): ImageMediaType | undefined {
  const normalized = path.replaceAll('\\', '/')
  const name = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase()
  const extension = name.slice(name.lastIndexOf('.') + 1) as keyof typeof IMAGE_MEDIA_TYPES
  return IMAGE_MEDIA_TYPES[extension]
}

/**
 * Present complete image bytes with fit-width and fixed-scale viewing.
 * @param props - document bytes, resource identity, and locale.
 * @returns a rounded image fitted or scaled at its intrinsic aspect ratio.
 */
export function ImageBody(props: ImageBodyProps): ReactNode {
  const { content, resourceAddress, t, renderFactorySlot, sessionId } = props
  const { tab } = props.useTabInfo()
  const preference = props.useStore(state => state.byTab[tab.id] ?? DEFAULT_ZOOM)
  const file = useMemo(() => hostFileOf(resourceAddress), [resourceAddress])
  const { path } = file
  const resource = props.useResource<'file'>(resourceAddress)
  const canCopy = tab.visible && resource.status === 'live'
  const mediaType = imageMediaType(path)
  const data = content.kind === 'bytes' ? content.data : undefined
  const version = content.kind === 'bytes' ? content.version : undefined
  const dragType = useMemo(() => data !== undefined && mediaType !== undefined && matchesRasterType(data, mediaType)
    ? mediaType : undefined, [data, mediaType])
  const [source, setSource] = useState<ImageSource>()
  const setPreference = useCallback((value: ZoomPreference): void => {
    props.actions.zoom(tab.id, value)
  }, [props.actions, tab.id])

  useEffect(() => { props.retainTab(tab.id, tab.signal) }, [props.retainTab, tab.id, tab.signal])

  useEffect(() => {
    if (data === undefined || mediaType === undefined) return
    let url: string | undefined
    try {
      url = URL.createObjectURL(new Blob([data], { type: mediaType }))
      setSource({ kind: 'ready', data, mediaType, url })
    } catch {
      setSource({ kind: 'failed', data, mediaType })
    }
    return () => {
      if (url !== undefined) URL.revokeObjectURL(url)
    }
  }, [data, mediaType])

  if (data === undefined || mediaType === undefined) {
    return <p className={css.status} role="alert">{t('unsupported')}</p>
  }
  if (source?.data !== data || source.mediaType !== mediaType) {
    return <LoadingIndicator label={t('loading')} />
  }
  if (source.kind === 'failed') return <p className={css.status} role="alert">{t('failed')}</p>
  const { name } = pathPartsOf(path)
  const parsed = parseFileAddress(resourceAddress)
  const feedbackEligible = parsed?.scope === 'session' && parsed.sessionId === sessionId && parsed.path === path
    && PROMPT_IMAGE_MEDIA_TYPES.has(source.mediaType)
  const labels: ZoomLabels = {
    controls: t('zoomControls'), menu: t('zoomMenu'), out: t('zoomOut'), into: t('zoomIn'),
    fitWidth: t('zoomFitWidth'), value: percent => t('zoomValue', { percent }),
  }
  return <LoadedImage key={JSON.stringify([tab.id, resourceAddress, source.url])} url={source.url} name={name} preference={preference}
    onPreference={setPreference} labels={labels} signal={tab.signal}
    scrollportRef={props.scrollportRef} t={t} renderFactorySlot={renderFactorySlot}
    file={file} data={source.data} readOriginal={canCopy ? props.readOriginal : undefined}
    version={version} prepareExport={props.prepareExport} menu={props.useContextMenu?.()} mediaType={mediaType} dragType={dragType}
    beginImageDrag={canCopy && file.sessionId === sessionId ? props.beginImageDrag : undefined}
    feedbackArtifact={feedbackEligible ? { kind: 'screenshot', sessionId, address: resourceAddress, path, mediaType: source.mediaType, bytes: source.data } : undefined} />
}

type LoadedImageProps = PropsRenderFactories & {
  readonly url: string
  readonly name: string
  readonly preference: ZoomPreference
  readonly onPreference: (preference: ZoomPreference) => void
  readonly labels: ZoomLabels
  readonly signal: AbortSignal
  readonly scrollportRef: ImageBodyProps['scrollportRef']
  readonly t: ImageBodyProps['t']
  readonly feedbackArtifact: Extract<ReviewArtifact, { kind: 'screenshot' }> | undefined
  readonly file: SessionFile
  readonly data: Uint8Array<ArrayBuffer>
  readonly readOriginal: ReadDocumentBytes | undefined
  readonly version: string | undefined
  readonly dragType: ImageMediaType | undefined
  readonly beginImageDrag: ImageInjected['beginImageDrag']
  readonly prepareExport: ImageInjected['prepareExport']
  readonly menu: ContextMenuBindings | undefined
  readonly mediaType: string
}

/** SVG stays in the browser's static image mode because its bytes only reach an img Blob URL. */
function LoadedImage({
  url, name, preference, onPreference, labels, signal, scrollportRef, t, renderFactorySlot, feedbackArtifact,
  file, data, readOriginal, version, dragType, beginImageDrag, prepareExport, menu, mediaType,
}: LoadedImageProps): ReactNode {
  const imageMenu = menu?.getTriggerProps({ kind: 'image', value: { sessionId: file.sessionId, path: file.path, url, name, mediaType } })
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [width, setWidth] = useState<number>()
  const image = useRef<HTMLImageElement>(null)
  const gesture = useRef<PreviewImageDrag | undefined>(undefined)
  const lifetime = useRef<AbortSignal | undefined>(undefined)
  const [dragFailure, setDragFailure] = useState(false)
  const draggable = state === 'ready' && version !== undefined && dragType !== undefined && beginImageDrag !== undefined
  useLayoutEffect(() => {
    if (!draggable) return
    const controller = new AbortController()
    lifetime.current = AbortSignal.any([controller.signal, signal])
    return () => {
      controller.abort()
      lifetime.current = undefined
      gesture.current = undefined
    }
  }, [draggable, version, signal, beginImageDrag, readOriginal])

  const dragStart = (event: DragEvent<HTMLImageElement>): void => {
    const sourceSignal = lifetime.current
    const { naturalWidth: width, naturalHeight: height } = event.currentTarget
    if (!draggable || sourceSignal === undefined || sourceSignal.aborted || readOriginal === undefined || width === 0 || height === 0) {
      event.preventDefault()
      return
    }
    gesture.current?.end()
    gesture.current = beginImageDrag(event.dataTransfer, {
      signal: sourceSignal,
      read: async (operation) => {
        const result = await readOriginal(file, operation)
        if (operation.aborted || sourceSignal.aborted || !result.ok) return
        const { data: latest, version: readVersion } = result.value
        if (readVersion !== version || latest.byteLength !== data.byteLength || latest.some((byte, index) => byte !== data[index])) return
        return { file: new File([latest], name, { type: dragType }), width, height }
      },
    })
    if (gesture.current === undefined) {
      event.preventDefault()
      setDragFailure(true)
    }
  }
  const dragEnd = (): void => {
    gesture.current?.end()
    gesture.current = undefined
  }
  return <>
    <div className={css.preview}>
      <ZoomViewport preference={preference} intrinsicWidth={width} horizontalInset={24}
        labels={labels} signal={signal} scrollportRef={scrollportRef} onPreference={onPreference}>
        <div className={css.frame} data-image-preview>
          {state === 'loading' && <LoadingIndicator label={t('loading')} />}
          {state === 'failed' && <p className={css.status} role="alert">{t('failed')}</p>}
          <div className={`${css.surface} ${zoomSurfaceClass}`} data-document-zoom-surface
            style={{ '--document-zoom-width': `${width ?? 0}px` } as CSSProperties} hidden={state !== 'ready'}>
            <img
              {...imageMenu}
              ref={image}
              className={css.image}
              src={url}
              alt={t('preview', { name })}
              decoding="async"
              draggable={draggable}
              title={draggable ? t('dragImage') : undefined}
              onDragStart={dragStart}
              onDragEnd={dragEnd}
              referrerPolicy="no-referrer"
              onLoad={(event) => { setWidth(event.currentTarget.naturalWidth); setState('ready') }}
              onError={() => { setState('failed') }}
            />
          </div>
        </div>
      </ZoomViewport>
      {state === 'ready' && readOriginal !== undefined && version !== undefined && prepareExport !== undefined && <div className={css.export}>
        <NativeImageExport file={file} data={data} version={version} mediaType={mediaType} read={readOriginal}
          prepare={prepareExport} signal={signal} t={t} />
      </div>}
      {state === 'ready' && readOriginal !== undefined && <CopyImage file={file} data={data} image={image}
        read={readOriginal} signal={signal} t={t} />}
      {dragFailure && <Toast text={t('imageDragUnavailable')} icon={<IconWarningOutlineRegular />} onDone={() => { setDragFailure(false) }} />}
    </div>
    {state === 'ready' && feedbackArtifact !== undefined
      ? renderFactorySlot('conversation.review.feedback', { artifact: feedbackArtifact }) : null}
  </>
}
