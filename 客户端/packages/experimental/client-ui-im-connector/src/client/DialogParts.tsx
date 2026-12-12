/** Data-driven footer actions, fields, choices and localized failures for bot dialogs. */
import { useCallback, useId, useState } from 'react'
import clsx from 'clsx'
import {
  Button, IconChevronDownOutlineRegular, IconLoadingOutlineRegular, IconPaperPlaneOutlineRegular,
  IconUserOutlineRegular, IconUsersOutlineRegular, Menu, type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { failureText, type Translate } from './copy.ts'
import css from './Dialog.module.css'

/** One localized footer command; busy actions keep an accessible waiting label. */
export interface DialogAction {
  readonly id: string
  readonly label: string
  readonly onClick: () => void
  readonly primary?: boolean
  readonly danger?: boolean
  readonly disabled?: boolean
  readonly busy?: boolean
  readonly busyLabel?: string
}

/**
 * Render the dialog's footer commands using the shared button primitive.
 * @param props - localized actions in display order.
 * @returns the footer button row.
 */
export function DialogActions({ actions }: { readonly actions: readonly DialogAction[] }) {
  return <div className={css.footerActions}>{actions.map(action => (
    <Button key={action.id} variant={action.primary && !action.danger ? 'primary' : 'outline'}
      className={clsx(action.primary && !action.danger ? css.primaryButton : css.secondaryButton, action.danger && css.danger)}
      disabled={action.disabled || action.busy} aria-label={action.busy ? action.busyLabel : undefined} onClick={action.onClick}>
      {action.busy ? <IconLoadingOutlineRegular className={css.spinner} /> : action.label}
    </Button>
  ))}</div>
}

/**
 * Show a localized failure, retaining the Host's detail for unrecognized errors.
 * @param props - failure value and translator.
 * @returns the alert.
 */
export function Failure({ error, t }: { readonly error: unknown; readonly t: Translate }) {
  const { summary, detail } = failureText(error, t)
  return <p className={css.failure} role="alert"><span>{summary}</span>{detail === undefined ? null : <small>{detail}</small>}</p>
}

/**
 * Render a labeled text or secret input with an optional validation message.
 * @param props - draft text, change callback, localized labels, and input state.
 * @returns the input field.
 */
export function TextField({ label, value, onChange, problem, secret = false, placeholder, disabled = false, autofocus = false }: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly problem?: string | undefined
  readonly secret?: boolean
  readonly placeholder?: string | undefined
  readonly disabled?: boolean
  readonly autofocus?: boolean
}) {
  const id = useId()
  const noteId = `${id}-note`
  return <div className={css.field}>
    <label className={css.label} htmlFor={id}>{label}</label>
    <input id={id} value={value} disabled={disabled} placeholder={placeholder} className={css.input}
      type={secret ? 'password' : 'text'} autoComplete={secret ? 'new-password' : 'off'} spellCheck={false}
      aria-invalid={problem === undefined ? undefined : true} aria-describedby={problem === undefined ? undefined : noteId}
      {...autofocus ? { 'data-modal-autofocus': '' } : {}} onChange={(event) => { onChange(event.target.value) }} />
    {problem === undefined ? null : <p id={noteId} className={css.problem}>{problem}</p>}
  </div>
}

/** A named option in a choice menu. */
export interface ChoiceOption { readonly id: string; readonly label: string }
/** A group heading and its options. */
export interface ChoiceGroup { readonly id: string; readonly label: string; readonly options: readonly ChoiceOption[] }

/**
 * Render a labeled selector using the shared menu with keyboard and focus handling.
 * @param props - selected id, offered groups, localized labels and change callback.
 * @returns the choice field.
 */
export function ChoiceField({ label, value, groups, placeholder, onChange, disabled = false }: {
  readonly label: string
  readonly value: string
  readonly groups: readonly ChoiceGroup[]
  readonly placeholder: string
  readonly onChange: (value: string) => void
  readonly disabled?: boolean
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const chosen = groups.flatMap(group => group.options).find(option => option.id === value)
  const labeled = groups.length > 1 || groups.some(group => group.label !== '')
  const items: MenuEntry[] = groups.flatMap(group => [
    ...labeled ? [{ type: 'label' as const, id: `label:${group.id}`, text: group.label }] : [],
    ...group.options.map(option => ({ id: option.id, label: option.label })),
  ])
  const close = useCallback((): void => { setOpen(false) }, [])
  const select = useCallback((next: string): void => { setOpen(false); onChange(next) }, [onChange])
  return <div className={css.field}>
    <span className={css.label} id={`${id}-label`}>{label}</span>
    <Menu open={open} onClose={close} portal autoFocus listClassName={css.selectMenu}
      items={items} selectedId={value} onSelect={select} anchor={(
        <button type="button" className={css.select} disabled={disabled} aria-haspopup="menu" aria-expanded={open}
          aria-labelledby={`${id}-label ${id}-value`} onClick={() => { setOpen(current => !current) }}>
          <span id={`${id}-value`} className={clsx(css.selectValue, value === '' && css.selectPlaceholder)}>
            {value === '' ? placeholder : chosen?.label ?? value}
          </span>
          <IconChevronDownOutlineRegular size={14} className={css.selectChevron} aria-hidden="true" />
        </button>
      )} />
  </div>
}

/** One mutually exclusive choice, with an optional existing glyph or reported owner avatar. */
export interface ChoiceCard<Value extends string> {
  readonly value: Value
  readonly title: string
  readonly description?: string | undefined
  readonly mark?: 'im' | 'owner' | 'anyone'
  readonly avatar?: string | undefined
}

function ChoiceMark({ mark, avatar }: Pick<ChoiceCard<string>, 'mark' | 'avatar'>) {
  const [failed, setFailed] = useState<string | undefined>()
  if (mark === 'owner') {
    if (avatar !== undefined && failed !== avatar) return <img src={avatar} className={css.ownerAvatar} alt=""
      draggable={false} referrerPolicy="no-referrer" onError={() => { setFailed(avatar) }} />
    return <IconUserOutlineRegular size={20} />
  }
  if (mark === 'anyone') return <IconUsersOutlineRegular size={20} />
  return <IconPaperPlaneOutlineRegular size={24} />
}

/**
 * Render mutually exclusive cards from plain display data.
 * @param props - localized choices, selected value and change callback.
 * @returns the radio group.
 */
export function ChoiceCards<Value extends string>({ label, value, cards, onChange, autofocus = false }: {
  readonly label: string
  readonly value: Value
  readonly cards: readonly ChoiceCard<Value>[]
  readonly onChange: (value: Value) => void
  readonly autofocus?: boolean
}) {
  return <div className={css.choices} role="radiogroup" aria-label={label}>{cards.map(card => (
    <button key={card.value} type="button" role="radio" className={css.choice} aria-checked={card.value === value}
      {...autofocus && card.value === value ? { 'data-modal-autofocus': '' } : {}} onClick={() => { onChange(card.value) }}>
      {card.mark === undefined ? null : <span className={css.choiceIcon} aria-hidden="true"><ChoiceMark mark={card.mark} avatar={card.avatar} /></span>}
      <span className={css.choiceText}><span className={css.choiceTitle}>{card.title}</span>
        {card.description === undefined ? null : <span className={css.choiceDescription}>{card.description}</span>}
      </span>
    </button>
  ))}</div>
}
