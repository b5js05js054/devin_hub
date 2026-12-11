/** Toolbar action whose asynchronous result belongs only to its visible preview. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { IconWarningOutlineRegular, Toast, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import css from '../TextPreview.module.css'

/** @param props - control labels, tab lifetime, and the requested operation. @returns The toolbar button and its transient result. */
export function FileActionButton({ label, icon, success, failure, tabSignal, run }: {
  readonly label: string
  readonly icon: ReactNode
  readonly success: string
  readonly failure: string
  readonly tabSignal: AbortSignal
  readonly run: (signal: AbortSignal) => Promise<void>
}): ReactNode {
  const pending = useRef<AbortController | undefined>(undefined)
  const [state, setState] = useState<'pending' | 'success' | 'failure'>()
  // Retire the operation in the commit that removes its control.
  useLayoutEffect(() => () => { pending.current?.abort() }, [])

  const start = async (): Promise<void> => {
    if (tabSignal.aborted || pending.current !== undefined) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, tabSignal])
    pending.current = controller
    setState('pending')
    try {
      await run(signal)
      if (!signal.aborted) setState('success')
    } catch {
      if (!signal.aborted) setState('failure')
    } finally {
      pending.current = undefined
      controller.abort()
    }
  }

  return <>
    <Tooltip label={label} side="bottom" delayMs={500} portal>
      <button type="button" className={css.tool} aria-label={label} aria-disabled={state === 'pending' || undefined}
        onClick={() => { void start() }}>
        {icon}
      </button>
    </Tooltip>
    {(state === 'success' || state === 'failure') && <Toast
      text={state === 'success' ? success : failure}
      {...(state === 'success' ? { tone: 'success' } : { icon: <IconWarningOutlineRegular /> })}
      onDone={() => { setState(undefined) }} />}
  </>
}
