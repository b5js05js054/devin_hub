/** Explicit shared reading action in the existing Session row menu. */
import { IconCheckOutlineRegular, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MarkReadingInjected, SessionMenuItemProps } from '../contract/slots.ts'

/**
 * Offer one versioned reading action for an ordinary, unarchived Session.
 * @param props - row identity, access and reading hooks, and the Host write callback.
 * @returns the action while shared reading is available and allowed.
 */
export function MarkReadingMenuItem({
  sessionId, useMenuOpenState, useShortcuts, useSessions, useSessionAccess, useReading, useArchived, markReading, t,
}: SessionMenuItemProps<MarkReadingInjected>) {
  const [, setMenuOpen] = useMenuOpenState()
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'session.toggleRead'))
  const allowed = useSessionAccess(sessionId, 'session/markReading')
  const row = useSessions(snapshot => snapshot.byId[sessionId])
  const archived = useArchived(ids => ids.has(sessionId))
  const ready = useReading(reading => reading.phase === 'ready')
  const record = useReading(reading => reading.records.get(sessionId))
  if (!allowed || !ready || archived || row === undefined || row.origin === 'subagent') return null
  const unread = record !== undefined && (record.manualUnread || record.completedSeq !== record.readSeq)
  return (
    <MenuItemButton
      shortcut={shortcut}
      icon={<IconCheckOutlineRegular />}
      onSelect={() => {
        setMenuOpen(false)
        markReading({ sessionId, action: { kind: 'mark', unread: !unread, revision: record?.revision ?? null } })
      }}
    >
      {t(unread ? 'menu.markRead' : 'menu.markUnread')}
    </MenuItemButton>
  )
}
