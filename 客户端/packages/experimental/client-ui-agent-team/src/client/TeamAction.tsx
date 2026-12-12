import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  TeamMemberProjection,
  TeamTaskView as TeamTask,
} from '@deepseek-ai/dsh-experimental-agent-team/client'
import type { SessionProjectionMap, SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import {
  IconChevronDownOutlineRegular,
  IconUserOutlineRegular, IconUsersOutlineRegular, StateDot, Switch, Tag, Tooltip,
  useAnchoredPosition, useDismissOnOutsidePointer, type StateDotState,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/types'
import { NS, type TeamKey } from './locales.ts'
import { teamRoot } from './team-root.ts'
import css from './TeamAction.module.css'

/** One direct child in the Lead's subagent catalog. */
type SubagentEntry = SessionProjectionMap['subagentCatalog'][number]

/** Lifecycle modes a child conversation opens with; an external execution has none. */
export type TeamSubagentMode = NonNullable<SessionSnapshot['subagent']>['address']['mode']

/** Business actions injected by the browser plugin. */
export interface TeamActionInjected {
  /** Persist Team mode for the displayed root without changing its board. */
  selectMode: (sessionId: SessionId, enabled: boolean) => Promise<void>
  /** Open a roster Session from the current conversation. */
  openTeammate: (sessionId: SessionId, childSessionId: SessionId) => void
  /** Open an ordinary subagent Session of the Lead with the mode its catalog entry records. */
  openSubagent: (sessionId: SessionId, childSessionId: SessionId, mode: TeamSubagentMode) => void
}

/** Durable lifecycle overlaid with the member Session's live turn activity. */
type MemberStatus = 'running' | 'inactive' | 'provisioning' | 'failed'

/** Live activity of a child outside the roster; `external` names an execution without a Session. */
type SubagentStatus = 'running' | 'completed' | 'inactive' | 'external'

/** Stable empty list, so a Lead without children outside its roster never re-renders the panel. */
const NO_SUBAGENTS: readonly SubagentEntry[] = []

/** Full props of the Team conversation-header action. */
export type TeamActionProps =
  PropsRuntime<'conversation.session.header.actions'> & PropsRenderSlots<'conversation.agent-team.jobs' | 'conversation.agent-team.project-boards'>
  & PropsRenderFactories & TeamActionInjected & PropsLocale<typeof NS>

function statusKey(status: TeamTask['status']): TeamKey {
  switch (status) {
    case 'pending': return 'status.pending'
    case 'in_progress': return 'status.in_progress'
    case 'completed': return 'status.completed'
    /* v8 ignore next -- Team views omit deleted task tombstones. */
    case 'deleted': return 'status.completed'
  }
}

function memberStatusKey(status: MemberStatus): TeamKey {
  switch (status) {
    case 'running': return 'memberStatus.running'
    case 'inactive': return 'memberStatus.inactive'
    case 'provisioning': return 'memberStatus.provisioning'
    case 'failed': return 'memberStatus.failed'
  }
}

function memberDotState(status: Exclude<MemberStatus, 'inactive'>): StateDotState {
  switch (status) {
    case 'running':
    case 'provisioning': return 'ongoing'
    case 'failed': return 'error'
  }
}

function subagentStatusKey(status: SubagentStatus): TeamKey {
  switch (status) {
    case 'running': return 'memberStatus.running'
    case 'completed': return 'subagentStatus.completed'
    case 'inactive': return 'memberStatus.inactive'
    case 'external': return 'subagentStatus.external'
  }
}

function taskDotState(task: TeamTask): StateDotState {
  switch (task.status) {
    case 'pending': return task.ready ? 'idle' : 'warning'
    case 'in_progress': return 'ongoing'
    case 'completed': return 'done'
    /* v8 ignore next -- Team views omit deleted task tombstones. */
    case 'deleted': return 'idle'
  }
}

type TeamMemberRowProps = Pick<TeamActionProps,
  'sessionId' | 'useSessions' | 'useSessionStatus' | 'openTeammate' | 't'
> & {
  member: TeamMemberProjection
  memberCount: number
  onError: (message: string) => void
}

function TeamMemberRow({
  member, memberCount, sessionId, useSessions, useSessionStatus, openTeammate, onError, t,
}: TeamMemberRowProps) {
  const model = useSessions(state => state.projectionsBySession[member.id]?.values.modelSelection?.next?.model)
  const running = useSessionStatus(state => state.get(member.id)?.running)
  const summaryRunning = useSessions(state => state.byId[member.id]?.running)
  const status: MemberStatus = member.phase === 'active'
    ? (running ?? summaryRunning) === true ? 'running' : 'inactive'
    : member.phase
  const isCurrent = member.id === sessionId
  const highlightCurrent = isCurrent && memberCount > 1
  const inert = isCurrent || status === 'failed' || status === 'provisioning'

  return (
    <Tooltip label={t('open')} side="bottom" gap={4} disabled={inert}>
      <button
        type="button"
        className={highlightCurrent ? `${css.member} ${css.memberCurrent}` : css.member}
        disabled={inert}
        onClick={() => {
          try {
            openTeammate(sessionId, member.id)
          } catch (reason) {
            onError(String(reason))
          }
        }}
      >
        <span className={css.memberDot}>
          {status === 'inactive'
            ? <IconUserOutlineRegular size={14} className={css.inactiveIcon} />
            : <StateDot state={memberDotState(status)} />}
        </span>
        <span className={css.memberText}>
          <span className={css.memberName}>
            <span className={css.memberNameText}>{member.name}</span>
            {isCurrent && <Tag tone="info" className={css.currentTag}>{t('current')}</Tag>}
          </span>
          <small>
            {t(memberStatusKey(status))}
            {model !== undefined && (
              <span className={css.memberModel}>{` · ${t('model')}: ${model}`}</span>
            )}
          </small>
          {member.error !== undefined && <small className={css.diagnostic}>{member.error}</small>}
        </span>
      </button>
    </Tooltip>
  )
}

type TeamSubagentRowProps = Pick<TeamActionProps,
  'sessionId' | 'useSessions' | 'useSessionStatus' | 'openSubagent' | 'renderFactorySlot' | 't'
> & {
  entry: SubagentEntry
  parentSessionId: SessionId
  onError: (message: string) => void
}

/**
 * Card for a Lead child outside the roster, such as a delegated one-shot
 * expert. It shares the member card's shape and activity sources but carries
 * no durable roster phase.
 */
function TeamSubagentRow({
  entry, parentSessionId, sessionId, useSessions, useSessionStatus, openSubagent, onError, renderFactorySlot, t,
}: TeamSubagentRowProps) {
  const model = useSessions(state => state.projectionsBySession[entry.id]?.values.modelSelection?.next?.model)
  const running = useSessionStatus(state => state.get(entry.id)?.running)
  const summaryRunning = useSessions(state => state.byId[entry.id]?.running)
  const completed = useSessions(state => state.byId[entry.id]?.projectionValues?.subagentTiming?.lastTurnCompleted)
  const mode = entry.mode === 'external' ? undefined : entry.mode
  const status: SubagentStatus = mode === undefined
    ? 'external'
    : (running ?? summaryRunning) === true ? 'running' : completed === true ? 'completed' : 'inactive'
  const isCurrent = entry.id === sessionId
  const open = mode === undefined
    ? undefined
    : (): void => {
      try {
        openSubagent(sessionId, entry.id, mode)
      } catch (reason) {
        onError(String(reason))
      }
    }
  const inert = isCurrent || open === undefined

  return (
    <Tooltip label={t('openSubagent')} side="bottom" gap={4} disabled={inert}>
      <button
        type="button"
        className={isCurrent ? `${css.member} ${css.memberCurrent}` : css.member}
        disabled={inert}
        onClick={open}
      >
        <span className={css.memberDot}>
          {status === 'running' || status === 'completed'
            ? <StateDot state={status === 'running' ? 'ongoing' : 'done'} />
            : <IconUserOutlineRegular size={14} className={css.inactiveIcon} />}
        </span>
        <span className={css.memberText}>
          <span className={css.memberName}>
            <span className={css.memberNameText}>{entry.label ?? entry.id}</span>
            {isCurrent && <Tag tone="info" className={css.currentTag}>{t('current')}</Tag>}
          </span>
          <small>
            {t(subagentStatusKey(status))}
            {mode !== undefined && renderFactorySlot('delegation.identity', { parentSessionId, childSessionId: entry.id })}
            {model !== undefined && (
              <span className={css.memberModel}>{` · ${t('model')}: ${model}`}</span>
            )}
          </small>
        </span>
      </button>
    </Tooltip>
  )
}

function formatWriteScopeWarning(warning: string, t: TranslateNS<typeof NS>): string {
  const taskId = /^write scopes overlap with (task-\d+)$/u.exec(warning)?.[1]
  return taskId === undefined ? warning : t('writeScopeOverlap', { taskId })
}

/** Task card with a two-line description clamp expanded from a toggle in the meta row. */
function TaskCard({ task, t }: { task: TeamTask; t: TranslateNS<typeof NS> }) {
  const [expanded, setExpanded] = useState(false)
  const [clamped, setClamped] = useState(false)
  const textRef = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    if (expanded) return
    const paragraph = textRef.current
    /* v8 ignore next -- the paragraph mounts in the same commit as the effect. */
    if (paragraph === null) return
    const measure = (): void => { setClamped(paragraph.scrollHeight > paragraph.clientHeight + 1) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(paragraph)
    return () => { observer.disconnect() }
  }, [task.description, expanded])
  return (
    <article className={css.task}>
      <div className={css.taskTitle}>
        <strong>{task.subject}</strong>
        <span className={css.taskState}>
          <StateDot state={taskDotState(task)} />
          <span>{t(statusKey(task.status))}</span>
        </span>
      </div>
      <p ref={textRef} className={expanded ? undefined : css.clampedDescription}>{task.description}</p>
      <div className={css.meta}>
        {(clamped || expanded) && (
          <button
            type="button"
            className={css.expandToggle}
            aria-expanded={expanded}
            onClick={() => { setExpanded(current => !current) }}
          >
            {t(expanded ? 'task.collapse' : 'task.expand')}
            <IconChevronDownOutlineRegular size={12} className={expanded ? css.expandToggleOpen : undefined} />
          </button>
        )}
        <span>{task.id}</span>
        <span>{t('owner')}: {task.ownerName ?? t('unowned')}</span>
        {task.status === 'pending' && <span>{task.ready ? t('ready') : t('blocked')}</span>}
        {task.blockedBy.length > 0 && <span>{t('blockedBy')}: {task.blockedBy.join(', ')}</span>}
        {task.writeScopes.length > 0 && <span>{t('writeScopes')}: {task.writeScopes.join(', ')}</span>}
        {(task.status === 'pending' || task.status === 'in_progress') && task.writeScopeWarnings.map(warning => (
          <span key={warning} className={css.warning}>{formatWriteScopeWarning(warning, t)}</span>
        ))}
      </div>
    </article>
  )
}

/**
 * Show the bound Team’s live shared tasks in the Session information panel.
 * @param props - Session identity, framework projection hooks, and localized copy.
 * @returns The same read-only task cards used by the Team action.
 */
export function SharedTasks({ sessionId, useSession, useSessions, t }: PropsRuntime<'conversation.session.panel.section'> & PropsLocale<typeof NS>) {
  const parentId = useSession(snapshot => snapshot.subagent?.address.parentSessionId)
  const team = useSessions((state) => {
    const leadId = teamRoot(state, parentId ?? sessionId)
    return leadId === undefined ? undefined : state.projectionsBySession[leadId]?.values.agentTeam
  })
  if (team === undefined) return <p className={css.emptyNotice}>{t('unavailable')}</p>
  return <>
    {team.failure !== undefined && (
      <div className={css.error} role="alert"><StateDot state="error" />{t('failure', { message: team.failure })}</div>
    )}
    {team.tasks.length === 0
      ? <p className={css.emptyNotice}>{t('empty')}</p>
      : <div className={css.tasks}>{team.tasks.map(task => <TaskCard key={task.id} task={task} t={t} />)}</div>}
  </>
}

/** Render the Lead's roster, subagents and task board alongside the current conversation's jobs. */
export function TeamAction({
  sessionId, useSession, useSessions, useSessionStatus, openTeammate, openSubagent, selectMode, renderSlot, renderFactorySlot, t,
}: TeamActionProps) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectingMode, setSelectingMode] = useState(false)
  const modeOwner = useRef<{ sessionId: SessionId; pending: boolean }>({ sessionId, pending: false })
  if (modeOwner.current.sessionId !== sessionId) modeOwner.current = { sessionId, pending: false }
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const triggerLabelRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const position = useAnchoredPosition({
    open, anchorRef: triggerRef, panelRef, gap: 5, margin: 16,
  })
  const positioned = position !== null
  const parentId = useSession(snapshot => snapshot.subagent?.address.parentSessionId)
  const leadSessionId = useSessions(state => teamRoot(state, parentId ?? sessionId))
  const team = useSessions(state => leadSessionId === undefined ? undefined : state.projectionsBySession[leadSessionId]?.values.agentTeam)
  const catalog = useSessions(state => leadSessionId === undefined
    ? undefined : state.projectionsBySession[leadSessionId]?.values.subagentCatalog)
  // A teammate is a catalog child as well; only children outside the roster
  // are listed separately, so no Session appears twice.
  const subagents = useMemo(() => {
    if (team === undefined || catalog === undefined) return NO_SUBAGENTS
    const roster = new Set(team.members.map(member => member.id))
    const outside = catalog.filter(entry => !roster.has(entry.id))
    return outside.length === 0 ? NO_SUBAGENTS : outside
  }, [team, catalog])
  const opening = useSession(snapshot => snapshot.openState === 'loading')
  const listing = useSessions(state => state.phase === 'pending')
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pinnedRef = useRef(false)

  const cancelHoverChange = (): void => {
    clearTimeout(hoverTimer.current)
    hoverTimer.current = undefined
  }

  useEffect(() => {
    cancelHoverChange()
    pinnedRef.current = false
    setOpen(false)
    setError(null)
    setSelectingMode(false)
  }, [sessionId])

  useEffect(() => {
    const owner = modeOwner.current
    return () => {
      if (modeOwner.current === owner) modeOwner.current = { sessionId, pending: false }
    }
  }, [sessionId])

  useEffect(() => cancelHoverChange, [])

  useLayoutEffect(() => {
    if (open && positioned && pinnedRef.current) panelRef.current?.focus()
  }, [open, positioned])

  const changeOpen = (next: boolean): void => {
    cancelHoverChange()
    if (!next) pinnedRef.current = false
    setOpen(next)
  }

  const scheduleHoverOpen = (): void => {
    cancelHoverChange()
    if (open) return
    const label = triggerLabelRef.current
    /* v8 ignore next -- the label mounts with the trigger that received the hover. */
    if (label === null) return
    // Icon-only trigger (label collapsed by the header container query):
    // hover-open would surprise on such a small target, so only click opens.
    if (getComputedStyle(label).display === 'none') return
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = undefined
      changeOpen(true)
    }, 150)
  }

  const scheduleHoverClose = (): void => {
    cancelHoverChange()
    if (pinnedRef.current) return
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = undefined
      changeOpen(false)
    }, 120)
  }

  useDismissOnOutsidePointer(rootRef, open, changeOpen, panelRef)

  useEffect(() => {
    if (!open) return
    const dismiss = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      cancelHoverChange()
      pinnedRef.current = false
      setOpen(false)
      if (panelRef.current?.contains(document.activeElement)) triggerRef.current?.focus()
    }
    document.addEventListener('keydown', dismiss)
    return () => { document.removeEventListener('keydown', dismiss) }
  }, [open])

  const compact = team !== undefined && team.members.length === 1 && team.tasks.length === 0
    && subagents.length <= 1

  return (
    <div
      ref={rootRef}
      className={css.root}
      data-team-action
      onMouseLeave={scheduleHoverClose}
    >
      <button
        type="button"
        ref={triggerRef}
        onMouseEnter={scheduleHoverOpen}
        className={css.trigger}
        aria-label={t('trigger')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          cancelHoverChange()
          pinnedRef.current = true
          if (!open) changeOpen(true)
          else panelRef.current?.focus()
        }}
      >
        <IconUsersOutlineRegular size={14} />
        <span ref={triggerLabelRef} className={css.triggerLabel}>{t('trigger')}</span>
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className={compact ? `${css.panel} ${css.panelCompact}` : css.panel}
          style={position ?? { visibility: 'hidden', left: 0, top: 0 }}
          role="dialog"
          tabIndex={-1}
          aria-label={t('trigger')}
          data-team-panel
          onMouseEnter={cancelHoverChange}
          onMouseLeave={scheduleHoverClose}
        >
          <div className={css.body}>
            {error !== null && (
              <div className={css.error} role="alert"><StateDot state="error" />{error}</div>
            )}
            {team === undefined && (
              <div className={css.notice} role="status">
                <StateDot state={opening || listing ? 'ongoing' : 'warning'} />
                {t(opening || listing ? 'loading' : 'unavailable')}
              </div>
            )}
            {team !== undefined && (
              <>
                {team.failure !== undefined && (
                  <div className={css.error} role="alert"><StateDot state="error" />{t('failure', { message: team.failure })}</div>
                )}
                <div className={css.mode}>
                  <span>{t('mode')}</span>
                  <Switch checked={team.enabled === true} label={t('mode')}
                    disabled={selectingMode || leadSessionId !== sessionId || team.failure !== undefined}
                    onChange={(enabled) => {
                      const owner = modeOwner.current
                      if (owner.pending || leadSessionId !== sessionId) return
                      owner.pending = true
                      setSelectingMode(true)
                      setError(null)
                      void selectMode(sessionId, enabled).catch((reason: unknown) => {
                        if (modeOwner.current === owner) setError(t('modeFailure', { message: String(reason) }))
                      }).finally(() => {
                        if (modeOwner.current !== owner) return
                        owner.pending = false
                        setSelectingMode(false)
                      })
                    }} />
                </div>
                {leadSessionId !== sessionId && <p className={css.emptyNotice}>{t('teamScope')}</p>}
                <section>
                  <h3>
                    {t('roster')}
                    {team.members.length > 1 && <span className={css.count}>{team.members.length}</span>}
                  </h3>
                  <div className={css.roster}>
                    {team.members.map(member => (
                      <TeamMemberRow
                        key={member.id}
                        member={member}
                        memberCount={team.members.length}
                        sessionId={sessionId}
                        useSessions={useSessions}
                        useSessionStatus={useSessionStatus}
                        openTeammate={openTeammate}
                        onError={setError}
                        t={t}
                      />
                    ))}
                  </div>
                </section>
                {subagents.length > 0 && (
                  <section>
                    <h3>
                      {t('subagents')}
                      <span className={css.count}>{subagents.length}</span>
                    </h3>
                    <div className={css.roster}>
                      {subagents.map(entry => (
                        <TeamSubagentRow
                          key={entry.id}
                          entry={entry}
                          parentSessionId={leadSessionId ?? sessionId}
                          renderFactorySlot={renderFactorySlot}
                          sessionId={sessionId}
                          useSessions={useSessions}
                          useSessionStatus={useSessionStatus}
                          openSubagent={openSubagent}
                          onError={setError}
                          t={t}
                        />
                      ))}
                    </div>
                  </section>
                )}
                <section>
                  {team.tasks.length === 0
                    ? <p className={css.emptyNotice}>{t('empty')}</p>
                    : (
                      <>
                        <h3>{t('tasks')}<span className={css.count}>{team.tasks.length}</span></h3>
                        <div className={css.tasks}>
                          {team.tasks.map(task => <TaskCard key={task.id} task={task} t={t} />)}
                        </div>
                      </>
                    )}
                </section>
              </>
            )}
            {renderSlot('conversation.agent-team.jobs', {})}
            {renderSlot('conversation.agent-team.project-boards', {})}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
