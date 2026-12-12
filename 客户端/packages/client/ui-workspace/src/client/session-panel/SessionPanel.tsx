/** Information about the Session shown in the main Conversation. */
import { useCallback, useEffect, useId, useRef, useState, type DragEvent } from 'react'
import { presentationOf, type SessionPanelDockable, type SessionPanelProbes, type SessionPanelVisibility } from './visibility.ts'
import {
  Button, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular,
  IconCloseOutlineRegular, IconInfoOutlineRegular, Tooltip, isBehindModal, observeComposition,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '../contract/slots.ts'
import css from './SessionPanel.module.css'

type ToggleProps = PropsRuntime<'conversation.session.header.utilities'> & PropsLocale<'workspace'> & InjectFace<PanelVisibilityInjected>

/** CSS docking observation and visibility actions shared by panel and header. */
export interface PanelVisibilityInjected {
  readonly hooks: {
    readonly visibility: HostObservable<SessionPanelVisibility>
    readonly dockable: HostObservable<SessionPanelDockable>
    readonly probes: HostObservable<SessionPanelProbes>
  }
  readonly toggle: (id: SessionId) => void
  readonly closeOverlay: (id: SessionId) => void
  readonly createProbeRef: (id: SessionId, probe: string) => (element: HTMLElement | null) => void
}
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

type PanelProps = PropsRuntime<'conversation.chat.aside'> & PropsLocale<'workspace'>
  & PropsRenderSlots<'conversation.session.panel.section'> & InjectFace<PanelSectionsInjected & PanelVisibilityInjected>
type SectionProps = PropsRuntime<'conversation.session.panel.section'> & PropsLocale<'workspace'>

function panelId(sessionId: SessionId): string {
  return 'session-information-' + encodeURIComponent(sessionId)
}

/**
 * Toggle the information panel for the Session shown in this header.
 * @param props - Session identity, localized label and shared visibility.
 * @returns The Session header control.
 */
export function SessionPanelToggle({ sessionId, useVisibility, useDockable, toggle, t }: ToggleProps) {
  const room = useDockable(state => state.get(sessionId))
  const visibility = useVisibility(state => state)
  const open = presentationOf(room === true, visibility, sessionId) !== 'hidden'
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
        disabled={room === undefined}
        onClick={() => { toggle(sessionId) }}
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
  const [dragged, setDragged] = useState<string>()
  const [drop, setDrop] = useState<{ id: string; placement: 'before' | 'after' }>()
  const endDrag = (): void => { setDragged(undefined); setDrop(undefined) }
  const placement = (id: string, event: DragEvent<HTMLElement>): 'before' | 'after' => {
    const rect = event.currentTarget.getBoundingClientRect()
    return id !== ENVIRONMENT_SECTION_ID && event.clientY <= rect.top + rect.height / 2 ? 'before' : 'after'
  }
  const dropSection = (id: string, event: DragEvent<HTMLElement>): void => {
    if (dragged === undefined) return
    event.preventDefault()
    if (dragged !== id) {
      const ids = sections.map(section => section.id).filter(section => section !== dragged)
      ids.splice(ids.indexOf(id) + (placement(id, event) === 'after' ? 1 : 0), 0, dragged)
      setSectionOrder(ids)
    }
    endDrag()
  }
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
      <section className={css.section} key={id} aria-labelledby={headingId}
        data-session-panel-section={id}
        data-dragging={dragged === id ? '' : undefined}
        data-drop-target={drop?.id === id ? drop.placement : undefined}
        onDragOver={(event) => {
          if (dragged === undefined) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          setDrop(dragged === id ? undefined : { id, placement: placement(id, event) })
        }}
        onDragLeave={(event) => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
          setDrop(current => current?.id === id ? undefined : current)
        }}
        onDrop={(event) => { dropSection(id, event) }}
      >
        <div className={css.sectionHeading}
          draggable={sortable && id !== ENVIRONMENT_SECTION_ID}
          onDragStart={(event) => {
            if (!sortable || id === ENVIRONMENT_SECTION_ID || (event.target instanceof Element && event.target.closest('button') !== null)) {
              event.preventDefault()
              return
            }
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('application/x-dsh-session-panel-section', id)
            setDragged(id)
          }}
          onDragEnd={endDrag}
        >
          <h3 id={headingId}>{label}</h3>
          {sortable && id !== ENVIRONMENT_SECTION_ID && <div className={css.orderActions}>
            {([-1, 1] as const).map((direction) => {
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
 * @returns The CSS dock probe and, while docked or opened over the Chat, the information panel.
 */
export function SessionPanel(props: PanelProps) {
  const { sessionId, useVisibility, useProbes, createProbeRef, closeOverlay, toggle, t } = props
  const probe = useId()
  const [probeRef] = useState(() => createProbeRef(sessionId, probe))
  const fits = useProbes(state => state.get(probe) === true)
  const visibility = useVisibility(state => state)
  const presentation = presentationOf(fits, visibility, sessionId)
  const panel = useRef<HTMLElement>(null)
  const id = panelId(sessionId)
  const headingId = id + '-heading'
  const close = useCallback((): void => {
    closeOverlay(sessionId)
    panel.current?.ownerDocument.getElementById(id + '-toggle')?.focus({ preventScroll: true })
  }, [closeOverlay, sessionId, id])
  useEffect(() => {
    if (presentation !== 'overlay') return
    const doc = panel.current?.ownerDocument
    if (doc === undefined) return
    const composition = observeComposition(doc)
    const outside = (event: PointerEvent): void => {
      if (!(event.target instanceof Element) || panel.current?.contains(event.target)
        || doc.getElementById(id + '-toggle')?.contains(event.target) || event.target.closest('[role=menu]') !== null) return
      closeOverlay(sessionId)
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || composition.guards(event) || isBehindModal(panel.current)) return
      event.preventDefault()
      close()
    }
    doc.addEventListener('pointerdown', outside)
    doc.addEventListener('keydown', escape)
    return () => { doc.removeEventListener('pointerdown', outside); doc.removeEventListener('keydown', escape); composition.dispose() }
  }, [presentation, closeOverlay, sessionId, id, close])
  return (<>
    <span ref={probeRef} className={css.dockProbe} data-session-panel-probe="" data-session-panel-reserve={visibility.pinned ? '' : undefined} />
    {presentation === 'hidden' ? null : <aside
      ref={panel}
      data-session-panel={presentation}
      id={id}
      className={css.panel}
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target) || isBehindModal(event.currentTarget)) return
        event.preventDefault()
        event.stopPropagation()
        if (presentation === 'docked') toggle(sessionId)
        close()
      }}
    >
      <div className={css.header}>
        <h2 id={headingId}>{t('panel.title')}</h2>
        <Tooltip label={t('panel.close')} side="bottom" align="end" portal>
          <Button
            size="sm"
            variant="toolbar"
            autoFocus={presentation === 'overlay'}
            aria-label={t('panel.close')}
            icon={<IconCloseOutlineRegular />}
            onClick={() => { if (presentation === 'docked') toggle(sessionId); close() }}
          />
        </Tooltip>
      </div>
      <PanelSections {...props} />
    </aside>}
  </>)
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
