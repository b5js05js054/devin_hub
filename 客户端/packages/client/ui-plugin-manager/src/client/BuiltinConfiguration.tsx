/** Existing built-in inventory and configuration contributions in the Plugins panel. */
import { useId, useState } from 'react'
import { SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'

/** Localized labels supplied by the existing built-in contributors. */
export interface BuiltinTab { readonly id: string; readonly label: string }
/** Ledger follows the original settings.plugins.tab registrations. */
export interface BuiltinInjected { readonly hooks: { builtinTabs: HostObservable<readonly BuiltinTab[]> } }
type Props = InjectFace<BuiltinInjected> & PropsRenderSlots<'settings.plugins.tab'>

/** @param props - existing tab ledger and child renderer. @returns selected built-in page without duplicating its form state. */
export function BuiltinConfiguration({ useBuiltinTabs, renderSlot }: Props) {
  const tabs = useBuiltinTabs(value => value)
  const id = useId()
  const [selected, setSelected] = useState<string>()
  const active = tabs.find(tab => tab.id === selected) ?? tabs[0]
  return <>
    {tabs.length > 1 ? <SegmentedTabs items={tabs.map(tab => ({ value: tab.id, label: tab.label, id: `${id}-${tab.id}`, panelId: `${id}-panel` })) as [{ value: string; label: string; id: string; panelId: string }, ...{ value: string; label: string; id: string; panelId: string }[]]}
      label={tabs.map(tab => tab.label).join(', ')} value={active?.id ?? ''} onChange={setSelected} /> : null}
    {active === undefined ? null : <section id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${active.id}`}>
      {renderSlot('settings.plugins.tab', {}, { only: active.id })}</section>}
  </>
}
