/** Request a browser download of the current file's complete, freshly authorized bytes. */
import { useState, type ReactNode } from 'react'
import type { FileActions } from '@deepseek-ai/dsh-client-ui-file-actions/types'
import { IconDownloadOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ReadDocumentBytes, SessionFile } from '../rpc.ts'
import { FileActionButton } from './FileActionButton.tsx'

/** @param props - the addressed file and existing authorized reader. @returns The document toolbar's download control. */
export function DownloadOriginal({ file, read, signal, t, save }: PropsLocale<'sidebarDocumentPreview'> & {
  readonly file: SessionFile
  readonly read: ReadDocumentBytes
  readonly signal: AbortSignal
  readonly save?: FileActions['save'] | undefined
}): ReactNode {
  const [saved, setSaved] = useState(false)
  return <FileActionButton label={t('downloadOriginal')} icon={<IconDownloadOutlineRegular />}
    success={t(saved ? 'downloadSaved' : 'downloadRequested')} failure={t('downloadFailed')} tabSignal={signal}
    run={async (operation) => {
      if (save !== undefined) {
        const result = await save({
          url: '', name: pathPartsOf(file.path).name, mediaType: 'application/octet-stream',
          read: async (signal) => {
            const result = await read(file, signal)
            signal.throwIfAborted()
            if (!result.ok) throw result.error
            return new Blob([result.value.data], { type: 'application/octet-stream' })
          },
        }, 'download', operation)
        operation.throwIfAborted()
        if (result.status === 'cancelled') return
        setSaved(result.status === 'saved')
        return
      }
      const result = await read(file, operation)
      operation.throwIfAborted()
      if (!result.ok) throw result.error
      const url = URL.createObjectURL(new Blob([result.value.data], { type: 'application/octet-stream' }))
      const link = document.createElement('a')
      try {
        link.href = url
        link.download = pathPartsOf(file.path).name
        document.body.append(link)
        link.click()
      } finally {
        link.remove()
        // Let the browser start consuming the Blob before dropping its URL.
        setTimeout(() => { URL.revokeObjectURL(url) }, 0)
      }
    }} />
}
