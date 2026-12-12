/** Shared menu surface retaining the existing theme, blur, and keyboard behavior. */
import { Menu, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MenuEntry, MenuItem } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsRenderSlots, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ShortcutCatalogEntry, Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { createMenuStore } from './store.ts'
import type { MenuActionView } from './types.ts'

/** Popup callbacks and shortcut subscription. */
export interface MenuOverlayInjected {
  hooks: { catalog: Shortcuts['catalog'] }
  close: () => void
  select: (id: string) => void
}
type Props = PropsStore<ReturnType<typeof createMenuStore>>
  & PropsRenderSlots<'contextMenu.icon' | 'contextMenu.content'> & InjectFace<MenuOverlayInjected>

function entries(
  actions: readonly MenuActionView[], catalog: readonly ShortcutCatalogEntry[],
  renderSlot: PropsRenderSlots<'contextMenu.icon'>['renderSlot'],
): MenuEntry[] {
  const row = (action: MenuActionView): MenuItem => {
    const shortcut = catalog.find(entry => entry.id === action.commandId)
    return {
      id: action.id, label: action.label,
      ...(action.disabled === undefined ? {} : { disabled: action.disabled }),
      ...(action.danger === undefined ? {} : { danger: action.danger }),
      ...(shortcut === undefined ? {} : { shortcut }),
      ...(action.icon === undefined ? {} : { icon: renderSlot('contextMenu.icon', { icon: action.icon }, { entryKey: action.icon.key }) }),
      ...(action.children === undefined ? {} : { submenu: action.children.map(row) }),
    }
  }
  return actions.flatMap(action => action.separatorBefore ? [{ type: 'separator', id: `${action.id}:separator` }, row(action)] : [row(action)])
}

/** @param props - framework-bound presentation, icon renderers, and commands. @returns one shared popup and feedback notice. */
export function MenuOverlay({ useStore, actions, renderSlot, close, select, useCatalog }: Props) {
  const { target, point, items, notice, occurrence } = useStore(value => value)
  const catalog = useCatalog(value => value)
  return <>
    <Menu key={occurrence} open={target !== null} anchor={null} portal autoFocus
      getAnchorRect={() => new DOMRect(point.x, point.y, 0, 0)}
      items={entries(items.filter(item => !item.afterContent), catalog, renderSlot)}
      footer={entries(items.filter(item => item.afterContent), catalog, renderSlot)} onClose={close} onSelect={select}>
      {target !== null && renderSlot('contextMenu.content', { target, dismiss: close }, { entryKey: target.kind })}
    </Menu>
    {notice !== null && <Toast key={notice.id} text={notice.text} {...notice.success ? { tone: 'success' as const } : {}}
      {...notice.action === undefined ? {} : { actions: [notice.action] }} onDone={() => { actions.notify(null) }} />}
  </>
}
