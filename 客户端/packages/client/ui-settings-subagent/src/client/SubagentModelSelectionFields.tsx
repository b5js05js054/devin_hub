/** User control for model-selectable subagent delegation in new sessions. */

import { useId, useState } from 'react'
import { Button, DisclosureRow, IconChevronDownOutlineRegular, Menu, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  SubagentModelCandidate,
  SubagentModelSelectionCardFace,
  SubagentModelSelectionCardState,
} from './subagent-model-selection-card-controller.ts'
import css from './SubagentModelSelectionFields.module.css'

/** Plain model state and callbacks supplied by the owning Subagent card. */
export type SubagentModelSelectionFieldsProps = PropsLocale<'settings.subagent'>
  & Pick<SubagentModelSelectionCardFace, 'toggleEnabled' | 'toggleModel' | 'retryCatalog' | 'toggleSmartRouting' | 'selectLightweightModel'>
  & { state: SubagentModelSelectionCardState }

/**
 * Render automatic routing with one lightweight choice and advanced manual authorization.
 * @param props - Locale copy, the card snapshot, and its staged actions.
 * @returns The smart policy and exact route permissions inside the shared card.
 */
export function SubagentModelSelectionFields(props: SubagentModelSelectionFieldsProps) {
  const { t, state } = props
  const smartId = useId()
  const [lightweightOpen, setLightweightOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const smartDisabled = !state.enabled || !state.writable || state.saving || state.catalogStatus !== 'ready'
  const route = state.smartRouting.lightweightModel
  const selected = state.candidates.find(candidate =>
    candidate.provider === route?.provider && candidate.model === route.model)
  const selectedLabel = route === undefined ? t('subagentSmartRoutingChoose')
    : `${selected?.providerName ?? route.provider} · ${selected?.modelName ?? route.model} (${route.provider}/${route.model})`
  const errorId = `${smartId}-lightweight-error`
  const availableGroups = new Map<string, {
    providerName: string
    candidates: SubagentModelCandidate[]
  }>()
  const unavailable: SubagentModelCandidate[] = []
  for (const candidate of state.candidates) {
    if (!candidate.available) {
      unavailable.push(candidate)
      continue
    }
    const group = availableGroups.get(candidate.provider)
    if (group === undefined) {
      availableGroups.set(candidate.provider, {
        providerName: candidate.providerName,
        candidates: [candidate],
      })
    } else {
      group.candidates.push(candidate)
    }
  }
  const renderCandidate = (candidate: SubagentModelCandidate) => (
    <label key={candidate.key} className={css.model}>
      <input
        type="checkbox"
        checked={candidate.selected}
        disabled={!state.writable || state.saving}
        onChange={() => { props.toggleModel(candidate.key) }}
      />
      <span>
        <span className={css.modelName}>{candidate.modelName}</span>
        <span className={css.route}>{`${candidate.providerName} · ${candidate.provider}/${candidate.model}`}</span>
      </span>
      {!candidate.available
        ? <span className={css.unavailable}>{t('subagentModelSelectionUnavailable')}</span>
        : null}
    </label>
  )
  return (
    <>
      <div className={css.permission}>
        <div className={css.toggleRow}>
          <span className={css.toggleLabel}>{t('subagentSmartRoutingToggle')}</span>
          <Switch checked={state.smartRouting.enabled} label={t('subagentSmartRoutingToggle')}
            disabled={!state.writable || state.saving} onChange={props.toggleSmartRouting} />
        </div>
        <p className={css.hint}>{t('subagentSmartRoutingHint')}</p>
        {state.smartRouting.enabled && !state.enabled
          ? <p className={css.notice} role="status">{t('subagentSmartRoutingInactive')}</p> : null}
      </div>
      {state.smartRouting.enabled
        ? (
          <div className={css.smartModels}>
            <div className={css.smartField}>
              <span className={css.toggleLabel}>{t('subagentSmartRoutingPrimary')}</span>
              <p className={css.sessionModel}>{t('subagentSmartRoutingSession')}</p>
            </div>
            <div className={css.smartField}>
              <span className={css.toggleLabel}>{t('subagentSmartRoutingLightweight')}</span>
              <Menu portal autoFocus className={css.smartMenu} open={lightweightOpen && !smartDisabled}
                anchor={(
                  <Button variant="outline" className={css.smartTrigger} aria-label={t('subagentSmartRoutingLightweight')}
                    aria-haspopup="menu" aria-expanded={lightweightOpen && !smartDisabled}
                    aria-invalid={state.lightweightInvalid || undefined}
                    aria-describedby={state.lightweightInvalid ? errorId : undefined}
                    disabled={smartDisabled} onClick={() => { setLightweightOpen(!lightweightOpen) }}>
                    <span className={css.smartValue}>{selectedLabel}</span>
                    <IconChevronDownOutlineRegular size={14} />
                  </Button>
                )}
                selectedId={selected?.key}
                items={state.candidates.filter(candidate => candidate.available).map(candidate => ({
                  id: candidate.key,
                  label: `${candidate.providerName} · ${candidate.modelName} (${candidate.provider}/${candidate.model})`,
                }))}
                onClose={() => { setLightweightOpen(false) }}
                onSelect={(key) => { props.selectLightweightModel(key); setLightweightOpen(false) }} />
              <p className={css.hint}>{t('subagentSmartRoutingAuthorize')}</p>
              {state.lightweightInvalid
                ? <p id={errorId} className={css.invalid}>{t(route === undefined
                  ? 'subagentSmartRoutingRequired' : 'subagentSmartRoutingUnavailable')}</p> : null}
            </div>
            <p className={css.hint}>{t('subagentSmartRoutingEffort')}</p>
          </div>
        ) : null}
      {state.enabled
        ? (
          <div className={css.selection}>
            {state.catalogStatus === 'loading'
              ? <p className={css.notice} role="status">{t('subagentModelSelectionLoading')}</p>
              : null}
            {state.catalogStatus === 'error'
              ? (
                <div className={css.catalogError} role="alert">
                  <span>{t('subagentModelSelectionLoadFailed')}</span>
                  <button type="button" disabled={state.saving} onClick={props.retryCatalog}>
                    {t('subagentModelSelectionRetry')}
                  </button>
                </div>
              )
              : null}
            {state.catalogPartial
              ? <p className={css.notice}>{t('subagentModelSelectionPartial')}</p>
              : null}
            {state.catalogStatus === 'ready' && availableGroups.size === 0
              ? <p className={css.notice}>{t('subagentModelSelectionEmpty')}</p> : null}
          </div>
        ) : null}
      <DisclosureRow title={t('subagentModelSelectionAdvanced')} icon={<IconChevronDownOutlineRegular size={14} />}
        open={advancedOpen} expandable expandOnRowClick className={css.advanced}
        onToggle={() => { setAdvancedOpen(!advancedOpen) }}>
        <div role="region" aria-label={t('subagentModelSelectionAdvanced')}>
          <div className={css.permission}>
            <div className={css.toggleRow}>
              <span className={css.toggleLabel}>{t('subagentModelSelectionToggle')}</span>
              <Switch checked={state.enabled} label={t('subagentModelSelectionToggle')}
                disabled={!state.writable || state.saving} onChange={props.toggleEnabled} />
            </div>
            <p className={css.hint}>
              {t(state.enabled ? 'subagentModelSelectionChoose' : 'subagentModelSelectionOff')}
            </p>
          </div>
          {state.enabled && state.candidates.length > 0
            ? (
              <fieldset className={css.models}>
                <legend>{t('subagentModelSelectionAllowed')}</legend>
                {[...availableGroups].map(([provider, group]) => (
                  <div key={provider} className={css.modelGroup}>
                    <div className={css.providerName}>{group.providerName}</div>
                    {group.candidates.map(renderCandidate)}
                  </div>
                ))}
                {unavailable.length > 0
                  ? (
                    <div className={css.modelGroup}>
                      <div className={css.providerName}>{t('subagentModelSelectionUnavailableGroup')}</div>
                      {unavailable.map(renderCandidate)}
                    </div>
                  )
                  : null}
              </fieldset>
            ) : null}
        </div>
      </DisclosureRow>
      {state.enabled && !state.smartRouting.enabled && !state.candidates.some(candidate => candidate.selected)
        ? <p className={css.invalid}>{t('subagentModelSelectionRequired')}</p> : null}
      {state.conflicted
        ? <p className={css.conflict} role="status">{t('subagentModelSelectionConflict')}</p>
        : null}
    </>
  )
}
