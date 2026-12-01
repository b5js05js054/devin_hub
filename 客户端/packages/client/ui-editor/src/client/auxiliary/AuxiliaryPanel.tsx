/** Pure-props read-only tools for the IDE workspace. */
import { useId, useState, type ReactNode } from 'react'
import { SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives'
import { GitTools } from './GitTools.tsx'
import { LanguageTools } from './LanguageTools.tsx'
import type { AuxiliaryProps } from './types.ts'
import css from './Auxiliary.module.css'

/** Render the Slot without reading a Context or a service.
 * @param props - owner data, framework seats and query callbacks.
 * @returns Git and language tool controls.
 */
export function AuxiliaryPanel(props: AuxiliaryProps): ReactNode {
  const [selected, setSelected] = useState<'git' | 'language'>('git')
  const id = useId()
  return (
    <details className={css.root} open>
      <summary className={css.summary}>{props.t('title')}</summary>
      <div className={css.tabs}>
        <SegmentedControl id={id} value={selected} onChange={setSelected} label={props.t('title')}
          options={[{ value: 'git', label: props.t('git') }, { value: 'language', label: props.t('language') }]} />
      </div>
      <div role="tabpanel" id={`${id}-git-panel`} aria-labelledby={`${id}-git`} hidden={selected !== 'git'}>
        {selected === 'git' && <GitTools {...props} />}
      </div>
      <div role="tabpanel" id={`${id}-language-panel`} aria-labelledby={`${id}-language`} hidden={selected !== 'language'}>
        {selected === 'language' && <LanguageTools {...props} />}
      </div>
    </details>
  )
}
