/** Slot adapter from the selected package to its localized resource description. */
import type { InjectFace, PropsLocale, PropsRuntime, HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import { BundleDescription, type BundleDescriptionProps } from './BundleDescription.tsx'

/** Description-specific injected values, scoped to the plugin's lifetime. */
export interface DescriptionInjected {
  readonly hooks: { detailLocale: HostObservable<LocaleSnapshot> }
  readonly imageUrl: BundleDescriptionProps['imageUrl']
}
type Props = PropsRuntime<'plugins.detail.section'> & PropsLocale<'pluginManager'> & InjectFace<DescriptionInjected>

/** @param props - detail subject and framework resource/locale readers. @returns the bundle description only. */
export function PluginDescription(props: Props) {
  const language = props.useDetailLocale(state => state.active)
  if (props.subject.kind !== 'bundle') return null
  return <BundleDescription name={props.subject.pkg.name} version={props.subject.pkg.version} language={language}
    useResource={props.useResource} imageUrl={props.imageUrl} t={props.t} />
}
