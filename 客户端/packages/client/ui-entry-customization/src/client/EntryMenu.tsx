/** Plain menu rows inside region-owned More menus. */
import { MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime, PropsLocale, InjectFace, HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '../types.ts'

/** Availability and callbacks owned by the plugin registration. */
export interface EntryInjected {
  readonly hooks: { canBrowse: HostObservable<boolean> }
  readonly browse: () => void
  readonly create: () => void
}
type Props = PropsRuntime<'sidebar.panellist.actions'> & PropsLocale<'entryCustomization'> & InjectFace<EntryInjected>

/** @param props - region's dismissal and locale with navigation actions. @returns creation and optional browse rows. */
export function EntryMenu({ onDismiss, browse, create, useCanBrowse, t }: Props) {
  const canBrowse = useCanBrowse(value => value)
  return <>
    {canBrowse ? <MenuItemButton onSelect={() => { onDismiss(); browse() }}>{t('browse')}</MenuItemButton> : null}
    <MenuItemButton onSelect={() => { onDismiss(); create() }}>{t('create')}</MenuItemButton>
  </>
}
