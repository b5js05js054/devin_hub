/** Copy the decoded preview as a PNG while the displayed source is still readable. */
import type { ReactNode, RefObject } from 'react'
import { IconCopyOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { FileActionButton } from '../document/FileActionButton.tsx'
import type { ReadDocumentBytes, SessionFile } from '../rpc.ts'
import css from './ImageBody.module.css'

const MAX_COPY_PIXELS = 16_777_216

async function writePng(png: Promise<Blob>): Promise<void> {
  // Supply the Blob promise in the click handler so the browser still has user activation.
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

/** @param props - decoded image, exact source bytes, and authorized file reader. @returns The image copy control. */
export function CopyImage({ file, data, image, read, signal, t }: PropsLocale<'sidebarImage'> & {
  readonly file: SessionFile
  readonly data: Uint8Array<ArrayBuffer>
  readonly image: RefObject<HTMLImageElement>
  readonly read: ReadDocumentBytes
  readonly signal: AbortSignal
}): ReactNode {
  return <div className={css.copy}>
    <FileActionButton label={t('copyImage')} icon={<IconCopyOutlineRegular />}
      success={t('imageCopied')} failure={t('imageCopyFailed')} tabSignal={signal}
      run={async (operation) => {
        if (!('clipboard' in navigator) || typeof ClipboardItem !== 'function') {
          throw new Error('Image clipboard is unavailable')
        }
        const png = (async () => {
          const result = await read(file, operation)
          operation.throwIfAborted()
          if (!result.ok) throw result.error
          const latest = result.value.data
          if (latest.byteLength !== data.byteLength || latest.some((byte, index) => byte !== data[index])) {
            throw new Error('Image source changed')
          }
          const node = image.current
          if (node === null) throw new Error('Image is no longer displayed')
          const { naturalWidth: width, naturalHeight: height } = node
          if (width === 0 || height === 0 || width * height > MAX_COPY_PIXELS) {
            throw new Error('Image dimensions exceed clipboard limits')
          }
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          const context = canvas.getContext('2d')
          if (context === null) throw new Error('Image conversion is unavailable')
          context.drawImage(node, 0, 0)
          const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((encoded) => {
              if (encoded === null) reject(new Error('PNG encoding failed'))
              else resolve(encoded)
            }, 'image/png')
          })
          operation.throwIfAborted()
          return blob
        })()
        const ready = Promise.withResolvers<Blob>()
        const cancel = (): void => { ready.reject(new DOMException('Image copy cancelled', 'AbortError')) }
        operation.addEventListener('abort', cancel, { once: true })
        try {
          void png.then(ready.resolve, ready.reject)
          await Promise.all([ready.promise, writePng(ready.promise)])
        } finally {
          operation.removeEventListener('abort', cancel)
        }
      }} />
  </div>
}
