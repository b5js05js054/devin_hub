/** Native export preparation does not replace the image's same-page composer gesture. */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { IconDownloadOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { FileDragService, PreparedFileDrag } from '@deepseek-ai/dsh-client-ui-file-drag/types'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ReadDocumentBytes, SessionFile } from '../rpc.ts'
import css from '../TextPreview.module.css'

/** @param props - displayed revision, source-owned reader, native preparation, and tab lifetime. @returns independent external-drag control. */
export function NativeImageExport({ file, data, version, mediaType, read, prepare, signal, t }: PropsLocale<'sidebarImage'> & {
  readonly file: SessionFile
  readonly data: Uint8Array<ArrayBuffer>
  readonly version: string
  readonly mediaType: string
  readonly read: ReadDocumentBytes
  readonly prepare: FileDragService['prepare']
  readonly signal: AbortSignal
}): ReactNode {
  const prepared = useRef<PreparedFileDrag>()
  const [state, setState] = useState<'pending' | 'ready' | 'failed'>('pending')
  useEffect(() => {
    const controller = new AbortController()
    const operation = AbortSignal.any([controller.signal, signal])
    setState('pending')
    void prepare({
      name: pathPartsOf(file.path).name, mediaType,
      read: async (signal) => {
        const result = await read(file, signal)
        operation.throwIfAborted()
        signal.throwIfAborted()
        if (!result.ok) throw result.error
        const latest = result.value.data
        if (result.value.version !== version || latest.byteLength !== data.byteLength || latest.some((byte, index) => byte !== data[index])) {
          throw new Error('Image source changed')
        }
        return new Blob([new Uint8Array(latest)], { type: mediaType })
      },
    }, operation).then((handle) => {
      if (operation.aborted) { handle.release(); return }
      prepared.current = handle
      setState('ready')
    }, () => { if (!operation.aborted) setState('failed') })
    return () => { controller.abort(); prepared.current?.release(); prepared.current = undefined }
  }, [file, data, version, mediaType, read, prepare, signal])
  return <Tooltip label={t(state === 'failed' ? 'exportFailed' : 'dragOriginal')} side='bottom' portal>
    <button type='button' className={css.tool} aria-label={t('dragOriginal')} aria-disabled={state !== 'ready' || undefined}
      draggable={state === 'ready'} onDragStart={(event) => {
        if (prepared.current === undefined || !prepared.current.start(event.dataTransfer, event.currentTarget)) event.preventDefault()
      }}>
      <IconDownloadOutlineRegular />
    </button>
  </Tooltip>
}
