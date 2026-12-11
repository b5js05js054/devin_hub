/** Request a browser download of the current file's complete, freshly authorized bytes. */
import type { ReactNode } from 'react'
import { IconDownloadOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ReadDocumentBytes, SessionFile } from '../rpc.ts'
import { FileActionButton } from './FileActionButton.tsx'

/** @param props - the addressed file and existing authorized reader. @returns The document toolbar's download control. */
export function DownloadOriginal({ file, read, signal, t }: PropsLocale<'sidebarDocumentPreview'> & {
  readonly file: SessionFile
  readonly read: ReadDocumentBytes
  readonly signal: AbortSignal
}): ReactNode {
  return <FileActionButton label={t('downloadOriginal')} icon={<IconDownloadOutlineRegular />}
    success={t('downloadRequested')} failure={t('downloadFailed')} tabSignal={signal}
    run={async (operation) => {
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
