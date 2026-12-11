// @vitest-environment jsdom
/** Image Blob ownership, media types, pane-contained rendering, and failure states. */
import { useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit'
import { ImageBody, imageMediaType, type ImageBodyProps } from '../src/client/image/ImageBody.tsx'
import { en } from '../src/client/image/locales.ts'
import { createZoomStore, type ZoomState } from '../src/client/zoom/store.ts'

const translations: ReadonlyMap<string, string> = new Map(Object.entries(en))
let createDescriptor: PropertyDescriptor | undefined
let revokeDescriptor: PropertyDescriptor | undefined
const create = vi.fn<(blob: Blob) => string>()
const revoke = vi.fn<(url: string) => void>()

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100)
  createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  create.mockReset().mockImplementation(() => `blob:https://preview.invalid/${create.mock.calls.length}`)
  revoke.mockReset()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
})

afterEach(() => {
  try { cleanup() } finally {
    if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
    else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
    if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
    else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

function props(path = 'asset.png', data: Uint8Array<ArrayBuffer> = new Uint8Array([1, 2, 3]),
  instance = createZoomStore().create(), controller = new AbortController()): ImageBodyProps {
  const subscribe = (listener: () => void) => instance.subscribe(listener)
  const snapshot = () => instance.getSnapshot()
  function useStore<T>(selector: (state: ZoomState) => T): T {
    return selector(useSyncExternalStore(subscribe, snapshot))
  }
  return {
    resourceAddress: `dsh-resource://file/session/image/${path}`,
    content: { kind: 'bytes', data },
    wrap: false,
    sessionId: 'image' as SessionId,
    useTabInfo: () => ({ tab: { id: 'image-tab' as TabId, signal: controller.signal, visible: true } }),
    useResource: () => ({ status: 'live', value: { absolutePath: path, bytes: data.length, version: 'v1' }, failure: undefined }),
    readOriginal: async () => ({ ok: true, value: { absolutePath: path, version: 'v1', offset: 0, data, bytes: data.length, eof: true } }),
    useStore,
    actions: instance.actions,
    retainTab: vi.fn(),
    renderFactorySlot: () => null,
    scrollportRef: vi.fn(),
    t: (key, params) => {
      const value = translations.get(key) ?? key
      return params === undefined ? value : Object.entries(params)
        .reduce((text, [name, replacement]) => text.replace(`{${name}}`, String(replacement)), value)
    },
  } as ImageBodyProps
}

function stubCanvasContext(drawImage: CanvasRenderingContext2D['drawImage'] = vi.fn()) {
  const context: Partial<CanvasRenderingContext2D> = { drawImage }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as CanvasRenderingContext2D)
}

function browserClipboard() {
  class ClipboardImage {
    constructor(readonly data: Record<string, Blob | Promise<Blob>>) {}
  }
  const paste: Blob[] = []
  const write = vi.fn(async ([item]: ClipboardImage[]) => {
    const data = item?.data['image/png']
    if (data !== undefined) paste.push(await data)
  })
  vi.stubGlobal('ClipboardItem', ClipboardImage)
  vi.stubGlobal('navigator', new Proxy(navigator, {
    has: (target, key) => key === 'clipboard' || Reflect.has(target, key),
    get(target, key): unknown {
      return key === 'clipboard' ? { write } : Reflect.get(target, key, target)
    },
  }))
  return { paste, write }
}

function decodedImage(): HTMLImageElement {
  const image = screen.getByRole<HTMLImageElement>('img', { hidden: true })
  Object.defineProperties(image, { naturalWidth: { value: 40 }, naturalHeight: { value: 20 } })
  fireEvent.load(image)
  return image
}

describe('ImageBody', () => {
  it.each([
    ['png', 'image/png'],
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['gif', 'image/gif'],
    ['webp', 'image/webp'],
    ['bmp', 'image/bmp'],
    ['ico', 'image/x-icon'],
    ['svg', 'image/svg+xml'],
  ] as const)('assigns .%s bytes the %s Blob media type', async (extension, mediaType) => {
    const view = render(<ImageBody {...props(`asset.${extension}`)} />)
    const image = await screen.findByRole('img', { hidden: true })
    expect(create.mock.calls[0]?.[0].type).toBe(mediaType)
    expect(image.getAttribute('src')).toBe('blob:https://preview.invalid/1')
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 10 })
    fireEvent.load(image)
    expect(screen.getByRole('toolbar', { name: 'Zoom controls' })).toBeTruthy()
    view.unmount()
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:https://preview.invalid/1')
  })

  it('offers feedback only after the displayed bitmap decodes and passes those exact bytes', async () => {
    const initial = props()
    const renderFactorySlot = vi.fn<ImageBodyProps['renderFactorySlot']>(() => null)
    const view = render(<ImageBody {...initial} renderFactorySlot={renderFactorySlot} />)
    const image = await screen.findByRole('img', { hidden: true })
    expect(renderFactorySlot).not.toHaveBeenCalled()
    fireEvent.load(image)
    expect(renderFactorySlot).toHaveBeenLastCalledWith('conversation.review.feedback', { artifact: {
      kind: 'screenshot', sessionId: 'image', address: 'dsh-resource://file/session/image/asset.png',
      path: 'asset.png', mediaType: 'image/png', bytes: new Uint8Array([1, 2, 3]),
    } })
    const bytes = initial.content.kind === 'bytes' ? initial.content.data : undefined
    expect(renderFactorySlot.mock.calls.at(-1)?.[1]).toMatchObject({ artifact: { bytes } })
    renderFactorySlot.mockClear()
    view.rerender(<ImageBody {...props('asset.png', new Uint8Array([9]))} renderFactorySlot={renderFactorySlot} />)
    const replaced = await screen.findByRole('img', { hidden: true })
    expect(renderFactorySlot).not.toHaveBeenCalled()
    fireEvent.error(replaced)
    expect(renderFactorySlot).not.toHaveBeenCalled()
  })

  it.each(['svg', 'bmp', 'ico'])('does not offer feedback for unsupported prompt images: %s', async (extension) => {
    const renderFactorySlot = vi.fn<ImageBodyProps['renderFactorySlot']>(() => null)
    render(<ImageBody {...props(`asset.${extension}`)} renderFactorySlot={renderFactorySlot} />)
    fireEvent.load(await screen.findByRole('img', { hidden: true }))
    expect(renderFactorySlot).not.toHaveBeenCalled()
  })

  it('copies a decoded non-PNG preview as a pasteable PNG', async () => {
    const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' })
    const drawImage = vi.fn()
    stubCanvasContext(drawImage)
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
      expect([this.width, this.height]).toEqual([40, 20])
      callback(png)
    })
    const { paste } = browserClipboard()
    render(<ImageBody {...props('photo.jpg')} />)
    expect(screen.queryByRole('button', { name: 'Copy image' })).toBeNull()
    const image = decodedImage()

    fireEvent.click(screen.getByRole('button', { name: 'Copy image' }))

    await waitFor(() => { expect(paste).toEqual([png]) })
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(image, 0, 0)
    expect(encode).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 'image/png')
  })

  it('reports refusal from the current file reader without copying previously displayed bytes', async () => {
    const { paste } = browserClipboard()
    const preview = props('photo.jpg')
    render(<ImageBody {...preview} readOriginal={async () => ({ ok: false,
      error: new RemoteError('workspace-file/not-found', 'Gone', { path: 'photo.jpg' }),
    })} />)
    const image = decodedImage()

    fireEvent.click(screen.getByRole('button', { name: 'Copy image' }))

    expect((await screen.findByRole('alert')).textContent).toBe(en.imageCopyFailed)
    expect(paste).toEqual([])
    expect(screen.getByRole('img')).toBe(image)
  })

  it('does not copy pixels from a preview whose original bytes have changed', async () => {
    const { paste } = browserClipboard()
    const preview = props('photo.jpg')
    const newer = props('photo.jpg', new Uint8Array([1, 2, 4]))
    render(<ImageBody {...preview} readOriginal={newer.readOriginal} />)
    decodedImage()

    fireEvent.click(screen.getByRole('button', { name: 'Copy image' }))

    expect((await screen.findByRole('alert')).textContent).toBe(en.imageCopyFailed)
    expect(paste).toEqual([])
  })

  it('reports clipboard denial and keeps the decoded image available', async () => {
    const { paste, write } = browserClipboard()
    write.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    stubCanvasContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => { callback(new Blob(['png'], { type: 'image/png' })) })
    render(<ImageBody {...props('photo.jpg')} />)
    const image = decodedImage()

    fireEvent.click(screen.getByRole('button', { name: 'Copy image' }))

    expect((await screen.findByRole('alert')).textContent).toBe(en.imageCopyFailed)
    expect(paste).toEqual([])
    expect(screen.getByRole('img')).toBe(image)
  })

  it.each(['close', 'switch'] as const)('does not publish a PNG produced after %s', async (action) => {
    const { paste, write } = browserClipboard()
    stubCanvasContext()
    const encoding = Promise.withResolvers<BlobCallback>()
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => { encoding.resolve(callback) })
    const controller = new AbortController()
    const initial = props('first.jpg', undefined, undefined, controller)
    const view = render(<ImageBody {...initial} />)
    decodedImage()
    fireEvent.click(screen.getByRole('button', { name: 'Copy image' }))
    const encoded = await encoding.promise
    const failures: unknown[] = []
    const writing = write.mock.results[0]
    if (writing?.type !== 'return') throw new Error('Clipboard write did not start')
    void writing.value.catch((error: unknown) => { failures.push(error) })

    try {
      if (action === 'close') {
        controller.abort()
        view.unmount()
      } else {
        view.rerender(<ImageBody {...props('second.jpg', new Uint8Array([4, 5, 6]))} />)
        decodedImage()
      }
      await waitFor(() => { expect(failures).toEqual([expect.objectContaining({ name: 'AbortError' })]) })
    } finally {
      await act(async () => { encoded(new Blob(['retired'], { type: 'image/png' })) })
    }
    expect(paste).toEqual([])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each(['version', 'bytes', 'denied', 'unchanged'] as const)(
    'rereads the displayed original for a drop with %s source', async (change) => {
      const data = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
      const initial = props('photo.png', data)
      const current = props('photo.png', change === 'bytes' ? new Uint8Array([...data, 1]) : data)
      const readOriginal: ImageBodyProps['readOriginal'] = async (file, signal) => {
        expect(file).toEqual({ sessionId: 'image', path: 'photo.png' })
        if (change === 'denied') return { ok: false, error: new RemoteError('workspace-file/not-found', 'Gone', { path: 'photo.png' }) }
        const result = await current.readOriginal(file, signal)
        return result.ok && change === 'version' ? { ok: true, value: { ...result.value, version: 'v2' } } : result
      }
      const offered = Promise.withResolvers<{ read(signal: AbortSignal): Promise<{ file: File } | undefined> }>()
      const beginImageDrag = (_transfer: DataTransfer, source: Parameters<typeof offered.resolve>[0]) => {
        offered.resolve(source)
        return { end() {} }
      }
      const preview = { ...initial, content: { kind: 'bytes' as const, data, version: 'v1' }, readOriginal, beginImageDrag }
      render(<ImageBody {...preview} />)
      const node = decodedImage()
      expect(node.draggable).toBe(true)
      fireEvent.dragStart(node, { dataTransfer: {} })
      const source = await offered.promise
      const image = await source.read(new AbortController().signal)
      if (change !== 'unchanged') expect(image).toBeUndefined()
      else {
        expect(image?.file).toMatchObject({ name: 'photo.png', type: 'image/png', size: 8 })
        const file = image!.file
        const contents = await new Promise<ArrayBuffer>((resolve) => {
          const reader = new FileReader()
          reader.onload = () => { resolve(reader.result as ArrayBuffer) }
          reader.readAsArrayBuffer(file)
        })
        expect([...new Uint8Array(contents)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
      }
    },
  )

  it('retires the displayed source when the preview is hidden during its reread', async () => {
    const data = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    const initial = props('photo.png', data)
    const original = Promise.withResolvers<Awaited<ReturnType<ImageBodyProps['readOriginal']>>>()
    const beginImageDrag = vi.fn<NonNullable<ImageBodyProps['beginImageDrag']>>(() => ({ end() {} }))
    const preview = {
      ...initial, content: { kind: 'bytes' as const, data, version: 'v1' },
      readOriginal: () => original.promise, beginImageDrag,
    }
    const view = render(<ImageBody {...preview} />)
    const node = decodedImage()
    fireEvent.dragStart(node, { dataTransfer: {} })
    const [, source] = beginImageDrag.mock.calls[0]!
    const read = source.read(new AbortController().signal)
    const useTabInfo: ImageBodyProps['useTabInfo'] = () => {
      const info = initial.useTabInfo()
      return { ...info, tab: { ...info.tab, visible: false } }
    }
    view.rerender(<ImageBody {...preview} useTabInfo={useTabInfo} />)
    expect(node.draggable).toBe(false)
    expect(source.signal.aborted).toBe(true)
    original.resolve(await initial.readOriginal({ sessionId: initial.sessionId, path: 'photo.png' }, new AbortController().signal))
    await expect(read).resolves.toBeUndefined()
  })

  it('keeps the image non-draggable, then shows it after decoding succeeds', async () => {
    const initial = props('photo.svg')
    const data = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')
    const offer = vi.fn()
    render(<ImageBody {...initial} content={{ kind: 'bytes', data, version: 'v1' }} beginImageDrag={offer} />)
    const image = await screen.findByRole('img', { hidden: true })
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 50 })
    expect(image.getAttribute('alt')).toBe('Image preview: photo.svg')
    expect(image.getAttribute('decoding')).toBe('async')
    expect(image.getAttribute('draggable')).toBe('false')
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(image.parentElement?.hasAttribute('hidden')).toBe(true)
    fireEvent.load(image)
    expect(image.parentElement?.hasAttribute('hidden')).toBe(false)
    expect(image.draggable).toBe(false)
    fireEvent.dragStart(image, { dataTransfer: {} })
    expect(offer).not.toHaveBeenCalled()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('button', { name: 'Choose zoom' }).textContent).toContain('100%')
  })

  it('revokes replaced bytes and reports image decode and Blob creation failures', async () => {
    const initial = props()
    const view = render(<ImageBody {...initial} />)
    const first = await screen.findByRole('img', { hidden: true })
    fireEvent.error(first)
    expect(screen.getByRole('alert').textContent).toBe(en.failed)
    const changed = props('asset.png', new Uint8Array([4, 5, 6]))
    view.rerender(<ImageBody {...changed} />)
    await screen.findByRole('img', { hidden: true })
    expect(revoke).toHaveBeenCalledWith('blob:https://preview.invalid/1')
    create.mockImplementationOnce(() => { throw new Error('Blob unavailable') })
    view.rerender(<ImageBody {...props('changed.png', new Uint8Array([7]))} />)
    expect((await screen.findByRole('alert')).textContent).toBe(en.failed)
    view.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:https://preview.invalid/2')
  })

  it('rejects text delivery and an unregistered suffix without creating a Blob', () => {
    const initial = props()
    const view = render(<ImageBody {...initial} content={{ kind: 'text', text: 'plain', pages: [], eof: true }} />)
    expect(screen.getByRole('alert').textContent).toBe(en.unsupported)
    view.rerender(<ImageBody {...props('asset.unknown')} />)
    expect(screen.getByRole('alert').textContent).toBe(en.unsupported)
    expect(create).not.toHaveBeenCalled()
  })

  it('matches media types case-insensitively on decoded path suffixes', () => {
    expect(imageMediaType('folder/PHOTO.JPEG')).toBe('image/jpeg')
    expect(imageMediaType('folder/no-extension')).toBeUndefined()
    expect(imageMediaType('folder/photo.avif')).toBeUndefined()
  })

  it('retains image zoom without recreating the image or Blob URL', async () => {
    const instance = createZoomStore().create()
    const initial = props('diagram.svg', new Uint8Array([4, 5, 6]), instance)
    const view = render(<ImageBody {...initial} />)
    const image = await screen.findByRole('img', { hidden: true })
    Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 200 })
    fireEvent.load(image)
    expect(screen.getByRole('button', { name: 'Choose zoom' }).textContent).toContain('38%')
    fireEvent.click(screen.getByRole('button', { name: 'Choose zoom' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '150%' }))
    expect(instance.getSnapshot().byTab['image-tab' as TabId]).toEqual({ kind: 'fixed', scale: 1.5 })
    expect(screen.getByRole('img')).toBe(image)
    expect(create).toHaveBeenCalledOnce()
    view.rerender(<ImageBody {...props('diagram.svg', initial.content.kind === 'bytes' ? initial.content.data : new Uint8Array(), instance)} />)
    expect(screen.getByRole('img')).toBe(image)
    expect(screen.getByRole('button', { name: 'Choose zoom' }).textContent).toContain('150%')
    fireEvent.click(screen.getByRole('button', { name: 'Choose zoom' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fit width' }))
    expect(instance.getSnapshot().byTab['image-tab' as TabId]).toEqual({ kind: 'fit-width' })
  })
})
