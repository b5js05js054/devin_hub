/** Information about the Session shown in the main Conversation. */
import {
  Button, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular,
  IconCloseOutlineRegular, IconInfoOutlineRegular, Tooltip, isBehindModal,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '../contract/slots.ts'
import css from './SessionPanel.module.css'

type PanelState = { open: boolean }
type PanelActions = { setOpen: (draft: PanelState, open: boolean) => void }

/**
 * Share the open state between the main Session's header and panel.
 * @returns A handle for one visibility state per active Session binding.
 */
export function createSessionPanelStore(): EngineStoreHandle<PanelState, PanelActions> {
  return defineStore({
    init: (): PanelState => ({ open: false }),
    actions: { setOpen: (draft, open) => { draft.open = open } },
  })
}

type PanelStoreProps = PropsStore<ReturnType<typeof createSessionPanelStore>>
type ToggleProps = PropsRuntime<'conversation.session.header.utilities'> & PropsLocale<'workspace'> & PanelStoreProps
/** Registered panel text and the identity used for order and rendering. */
export interface PanelSection {
  readonly id: string
  readonly label: string
}

/** Live section metadata and the browser's saved section order. */
export interface PanelSectionsInjected {
  readonly hooks: {
    readonly panelSections: HostObservable<readonly PanelSection[]>
    readonly panelSectionOrder: HostObservable<readonly string[] | undefined>
  }
  readonly setSectionOrder: (ids: readonly string[]) => void
}

type PanelProps = PropsRuntime<'conversation.session.panel'> & PropsLocale<'workspace'> & PanelStoreProps
  & PropsRenderSlots<'conversation.session.panel.section'> & InjectFace<PanelSectionsInjected>
type SectionProps = PropsRuntime<'conversation.session.panel.section'> & PropsLocale<'workspace'>

function panelId(sessionId: SessionId): string {
  return 'session-information-' + encodeURIComponent(sessionId)
}

/**
 * Toggle the information panel for the Session shown in this header.
 * @param props - Session identity, localized label and shared visibility.
 * @returns The Session header control.
 */
export function SessionPanelToggle({ sessionId, useStore, actions, t }: ToggleProps) {
  const open = useStore(state => state.open)
  const label = t('panel.title')
  const id = panelId(sessionId)
  return (
    <Tooltip label={label} side="bottom" align="end" portal>
      <Button
        id={id + '-toggle'}
        size="sm"
        variant="toolbar"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        icon={<IconInfoOutlineRegular size={16} />}
        onClick={() => { actions.setOpen(!open) }}
      />
    </Tooltip>
  )
}

/** The built-in Environment section leads every user-defined order. */
export const ENVIRONMENT_SECTION_ID = 'environment'

function arrangeSections(sections: readonly PanelSection[], order: readonly string[] | undefined): PanelSection[] {
  const remaining = new Map(sections.map(section => [section.id, section]))
  const arranged: PanelSection[] = []
  const savedOrder = Array.isArray(order) ? order : []
  for (const id of [ENVIRONMENT_SECTION_ID, ...savedOrder]) {
    const section = remaining.get(id)
    if (section === undefined) continue
    arranged.push(section)
    remaining.delete(id)
  }
  return arranged.concat([...remaining.values()])
}

function PanelSections({ sessionId, usePanelSections, usePanelSectionOrder, setSectionOrder, renderSlot, t }: PanelProps) {
  const sections = arrangeSections(usePanelSections(value => value), usePanelSectionOrder(value => value))
  const firstMovable = sections[0]?.id === ENVIRONMENT_SECTION_ID ? 1 : 0
  const sortable = sections.length - firstMovable > 1
  const move = (index: number, target: number): void => {
    if (target < firstMovable || target >= sections.length) return
    const ids = sections.map(section => section.id)
    const [id] = ids.splice(index, 1)
    if (id === undefined) return
    ids.splice(target, 0, id)
    setSectionOrder(ids)
  }
  return <div className={css.sections}>{sections.map(({ id, label }, index) => {
    const headingId = panelId(sessionId) + '-section-' + encodeURIComponent(id)
    return (
      <section className={css.section} key={id} aria-labelledby={headingId}>
        <div className={css.sectionHeading}>
          <h3 id={headingId}>{label}</h3>
          {sortable && id !== ENVIRONMENT_SECTION_ID && <div className={css.orderActions}>
            {([-1, 1] as const).map(direction => {
              const target = index + direction
              const unavailable = target < firstMovable || target >= sections.length
              const name = t(direction === -1 ? 'panel.moveUp' : 'panel.moveDown', { section: label })
              return <Tooltip key={direction} label={name} side="top" align="end" portal>
                <Button
                  size="sm"
                  aria-label={name}
                  aria-disabled={unavailable}
                  icon={direction === -1 ? <IconChevronUpOutlineRegular /> : <IconChevronDownOutlineRegular />}
                  onClick={() => { move(index, target) }}
                />
              </Tooltip>
            })}
          </div>}
        </div>
        {renderSlot('conversation.session.panel.section', {}, { only: id })}
      </section>
    )
  })}</div>
}

/**
 * Render the opened Session panel and return focus to its trigger on dismissal.
 * @param props - Session identity, localized labels, visibility and section outlet.
 * @returns The information panel, or null while closed.
 */
export function SessionPanel(props: PanelProps) {
  const { sessionId, useStore, actions, t } = props
  const open = useStore(state => state.open)
  if (!open) return null
  const id = panelId(sessionId)
  const headingId = id + '-heading'
  const close = (document: Document): void => {
    actions.setOpen(false)
    document.getElementById(id + '-toggle')?.focus({ preventScroll: true })
  }
  return (
    <aside
      id={id}
      className={css.panel}
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target) || isBehindModal(event.currentTarget)) return
        event.preventDefault()
        event.stopPropagation()
        close(event.currentTarget.ownerDocument)
      }}
    >
      <div className={css.header}>
        <h2 id={headingId}>{t('panel.title')}</h2>
        <Tooltip label={t('panel.close')} side="bottom" align="end" portal>
          <Button
            size="sm"
            variant="toolbar"
            autoFocus
            aria-label={t('panel.close')}
            icon={<IconCloseOutlineRegular />}
            onClick={event => close(event.currentTarget.ownerDocument)}
          />
        </Tooltip>
      </div>
      <PanelSections {...props} />
    </aside>
  )
}

/**
 * Show the current working folder from the bound Session's existing data.
 * @param props - Session and Workspace reads and localized field labels.
 * @returns The Environment section.
 */
export function SessionEnvironment({ sessionId, useSession, useSessions, useWorkspaces, t }: SectionProps) {
  const openState = useSession(session => session.openState)
  const directory = useSessions((state) => {
    const values = state.projectionsBySession[sessionId]?.values
    const current = values !== undefined && 'workingDirectory' in values ? values.workingDirectory : undefined
    return typeof current === 'string' && current !== '' ? current : state.byId[sessionId]?.cwd
  })
  const workspaceDirectory = useWorkspaces(state => state.items.find(workspace => workspace.sessionIds.includes(sessionId))?.path)
  const path = directory || workspaceDirectory
  return (
    <dl className={css.environment}>
      <dt>{t('panel.directory')}</dt>
      <dd className={css.path} dir="auto">{path ?? t(openState === 'loading' ? 'panel.loading' : 'panel.noDirectory')}</dd>
    </dl>
  )
}
