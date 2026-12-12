/** Bot images use platform-reported avatars; the existing paper-plane glyph is the fallback. */
import { useState } from 'react'
import { IconPaperPlaneOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

/**
 * Render the shared decorative IM glyph without introducing platform artwork.
 * @param props - requested edge in pixels.
 * @returns the existing paper-plane glyph.
 */
export function PlatformMark({ size }: { readonly size: number }) {
  return <IconPaperPlaneOutlineRegular size={size} />
}

/**
 * Render a reported avatar, falling back when no image is available or its load failed.
 * @param props - platform image URL, requested glyph size, and optional image class.
 * @returns the decorative image.
 */
export function BotAvatar({ avatar, size, className }: {
  readonly avatar: string | undefined
  readonly size: number
  readonly className?: string | undefined
}) {
  const [failed, setFailed] = useState<string | undefined>()
  if (avatar === undefined || failed === avatar) return <PlatformMark size={size} />
  return <img src={avatar} className={className} alt="" draggable={false} referrerPolicy="no-referrer"
    onError={() => { setFailed(avatar) }} />
}
