/**
 * The speaker control shared by the reply action row and the voice preference: a speaker while idle, four pulsing bars
 * from the click until sound, and a moving waveform while audio plays.
 */
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './ReadAloud.module.css'

const BARS = { loading: [0, 1, 2, 3], playing: [0, 1, 2, 3, 4] } as const

/** Canonical speaker-outline artwork retained locally until the shared icon set provides it. */
function SpeakerIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" strokeWidth={1} aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" stroke="currentColor"
        d="M2 5H4.1L7.47 1.88C7.77 1.6 8.2 1.8 8.2 2.2V13.8C8.2 14.2 7.77 14.4 7.47 14.12L4.1 11H2C1.72 11 1.5 10.78 1.5 10.5V5.5C1.5 5.22 1.72 5 2 5Z" />
      <path vectorEffect="non-scaling-stroke" stroke="currentColor" d="M10.46 5.91C11.91 6.93 11.91 9.07 10.46 10.09" />
      <path vectorEffect="non-scaling-stroke" stroke="currentColor" d="M12.01 3.7C15 5.79 15 10.21 12.01 12.3" />
    </svg>
  )
}

/** State, labels, and the one verb of the control. */
export interface ReadControlProps {
  /** Phase of the audio this control started; absent while idle. */
  readonly phase: 'loading' | 'playing' | undefined
  /** Name of the action that starts the audio. */
  readonly idleLabel: string
  /** Name of the action that stops it. */
  readonly busyLabel: string
  /** Whether the control refuses clicks. */
  readonly disabled?: boolean
  /** Start the audio, or stop it while it loads or plays. */
  readonly onToggle: () => void
}

/**
 * Render the control with the label of its next action as tooltip and accessible name.
 * @param props - phase, labels, and the toggle verb.
 * @returns the button.
 */
export function ReadControl({ phase, idleLabel, busyLabel, disabled, onToggle }: ReadControlProps) {
  const label = phase === undefined ? idleLabel : busyLabel
  return (
    <Tooltip label={label} side="bottom">
      <button
        type="button"
        className={css.action}
        aria-label={label}
        data-read-aloud={phase ?? 'idle'}
        data-action-ongoing={phase === undefined ? undefined : ''}
        disabled={disabled}
        onClick={onToggle}
      >
        {phase === undefined
          ? <SpeakerIcon />
          : <span className={css[phase]} aria-hidden="true">{BARS[phase].map(bar => <i key={bar} />)}</span>}
      </button>
    </Tooltip>
  )
}
