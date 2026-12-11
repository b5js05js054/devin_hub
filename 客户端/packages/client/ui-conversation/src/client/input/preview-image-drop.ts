/** Single-use native preview drag owned by one Conversation input hub. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PreviewDropImage, PreviewImageDrag, PreviewImageDragSource } from '../contract/input.ts'

const PREVIEW_IMAGE_TYPE = 'application/x-dsh-preview-image'
const PREVIEW_DRAG_LIFETIME_MS = 30_000

/** One mounted main composer and its live draft intake. */
export interface PreviewImageDropTarget {
  readonly sessionId: SessionId
  available(): boolean
  add(image: PreviewDropImage): void
  failed(): void
}

interface Offer {
  readonly target: PreviewImageDropTarget
  readonly token: string
  readonly expiresAt: number
  readonly signal: AbortSignal
  readonly read: PreviewImageDragSource['read']
  readonly cancel: () => void
  reading: boolean
}

/** Resolve only offers minted for the receiving composer instance and current Session. */
export class PreviewImageDrop {
  private target: PreviewImageDropTarget | undefined
  private offer: Offer | undefined

  /**
   * Bind the card's native events and retire its outstanding offers on removal.
   * @param card - committed main composer card.
   * @param target - this mount's Session and intake callbacks.
   * @returns cleanup for the exact card binding.
   */
  bind(card: HTMLElement, target: PreviewImageDropTarget): () => void {
    this.offer?.cancel()
    this.target = target
    const reset = (): void => { card.removeAttribute('data-preview-image-drop') }
    // Chromium protects the token until drop. An external file drag stays on its existing path.
    const transferOf = (event: DragEvent): DataTransfer | undefined => {
      const transfer = event.dataTransfer
      if (transfer === null || !transfer.types.includes(PREVIEW_IMAGE_TYPE) || transfer.types.includes('Files')) return
      event.preventDefault()
      event.stopPropagation()
      return transfer
    }
    const onDragOver = (event: DragEvent): void => {
      const transfer = transferOf(event)
      if (transfer === undefined) return
      const offer = this.currentOffer()
      const allowed = offer?.target === target && !offer.reading && target.available()
      transfer.dropEffect = allowed ? 'copy' : 'none'
      card.toggleAttribute('data-preview-image-drop', allowed)
      if (allowed) offer.signal.addEventListener('abort', reset, { once: true })
    }
    const onDragLeave = (event: DragEvent): void => {
      if (event.relatedTarget instanceof Node && card.contains(event.relatedTarget)) return
      reset()
    }
    const onDrop = (event: DragEvent): void => {
      const transfer = transferOf(event)
      if (transfer === undefined) return
      reset()
      const offer = this.currentOffer()
      if (offer?.target !== target || offer.reading || !target.available()) return
      if (transfer.getData(PREVIEW_IMAGE_TYPE) !== offer.token) return
      offer.reading = true
      void this.receive(offer)
    }
    card.addEventListener('dragover', onDragOver, true)
    card.addEventListener('dragleave', onDragLeave, true)
    card.addEventListener('drop', onDrop, true)
    return () => {
      if (this.target === target) this.dispose()
      card.removeEventListener('dragover', onDragOver, true)
      card.removeEventListener('dragleave', onDragLeave, true)
      card.removeEventListener('drop', onDrop, true)
      reset()
    }
  }

  /**
   * @param id - preview Session.
   * @param transfer - native dragstart store.
   * @param source - authorized original reader.
   * @returns the gesture's end handler, when started.
   */
  begin(id: SessionId, transfer: DataTransfer, source: PreviewImageDragSource): PreviewImageDrag | undefined {
    const target = this.target
    if (target?.sessionId !== id || !target.available() || source.signal.aborted) return
    this.offer?.cancel()
    const token = randomUUID()
    transfer.items.clear()
    transfer.setData(PREVIEW_IMAGE_TYPE, token)
    transfer.effectAllowed = 'copy'
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, source.signal])
    const cancel = (): void => { controller.abort() }
    const offer: Offer = {
      target, token, expiresAt: performance.now() + PREVIEW_DRAG_LIFETIME_MS,
      signal, read: operation => source.read(operation), cancel, reading: false,
    }
    this.offer = offer
    const expiry = setTimeout(cancel, PREVIEW_DRAG_LIFETIME_MS)
    signal.addEventListener('abort', () => {
      clearTimeout(expiry)
      if (this.offer === offer) this.offer = undefined
    }, { once: true })
    return { end: () => { if (!offer.reading) cancel() } }
  }

  /** Cancel an offer as soon as the live main Session stops owning its card. */
  validate(): void {
    if (this.offer !== undefined && !this.offer.target.available()) this.offer.cancel()
  }

  /** Retire this composer's offers and clear its destination. */
  dispose(): void {
    this.offer?.cancel()
    this.target = undefined
  }

  private currentOffer(): Offer | undefined {
    const offer = this.offer
    if (offer !== undefined && performance.now() >= offer.expiresAt) {
      offer.cancel()
      return undefined
    }
    return offer
  }

  private async receive(offer: Offer): Promise<void> {
    const { target, signal } = offer
    try {
      const image = await offer.read(signal)
      if (this.currentOffer() !== offer || !target.available()) return
      if (image === undefined) target.failed()
      else target.add(image)
    } catch (_error: unknown) {
      if (this.currentOffer() === offer && target.available()) target.failed()
    } finally {
      offer.cancel()
    }
  }
}
