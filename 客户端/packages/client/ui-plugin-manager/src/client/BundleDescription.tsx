/** Resource-owned plugin Markdown with explicit loading, absence, failure and retry states. */
import { useState, type ReactNode } from 'react'
import { Button, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './detail-resource.ts'
import css from './BundleDescription.module.css'

/** Description inputs from the plugin-detail slot owner and injected callbacks. */
export interface BundleDescriptionProps {
  readonly name: string
  readonly version: string | undefined
  readonly language: string
  readonly useResource: UseResource
  readonly imageUrl: (name: string, document: string, path: string, language: string) => string | undefined
  readonly t: TranslateNS<'pluginManager'>
}

/** @param props - selected bundle and framework resource reader. @returns safe Markdown or a localized read state. */
export function BundleDescription({ name, version, language, useResource, imageUrl, t }: BundleDescriptionProps): ReactNode {
  const [revision, setRevision] = useState(0)
  const query = new URLSearchParams({ language, version: version ?? '', read: String(revision) })
  const result = useResource<'plugin-detail'>(`dsh-resource://plugin-detail/${encodeURIComponent(name)}?${query}`)
  if (result.status === 'loading') return <p role="status">{t('detailLoading')}</p>
  if (result.status !== 'live' || result.value === undefined) return <section className={css.description}>
    <p role="alert">{t('detailFailed')}</p><Button size="sm" onClick={() => { setRevision(value => value + 1) }}>{t('retry')}</Button>
  </section>
  if (result.value.status === 'none') return <p>{t('detailEmpty')}</p>
  const detail = result.value
  return <section className={css.description} aria-label={t('detailTitle')}>
    <MarkdownText text={detail.markdown} labels={{ code: { copyLabel: t('copy'), copiedLabel: t('copied') }, footnotes: t('footnotes') }}
      pathImages={{ resolve: path => imageUrl(name, detail.path, path, language) }} />
  </section>
}
