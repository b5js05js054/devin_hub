/** External native renderer fixture: no editor or filesystem implementation is replaced. */
import { useEffect } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '../../../src/client/index.ts'

type NativeProps = PropsRuntime<'sidebar.right.tab.document.office.native'>
interface Probe { attempts: NativeProps[]; retired: string[] }
declare module '@deepseek-ai/cordis' {
  interface Context { officeNativeFixture: Probe }
}

function Native(props: NativeProps & { probe: Probe }) {
  const { tab } = props.useTabInfo()
  const revision = props.content.kind === 'renderer' ? props.content.revision : -1
  useEffect(() => {
    props.probe.attempts.push(props)
    if (props.content.kind === 'renderer') props.content.loaded('v1')
    return () => { props.probe.retired.push(`${tab.id}:${revision}`) }
  }, [tab.id, revision])
  return <article aria-label="Native read-only preview" data-native-tab={tab.id} data-native-revision={revision}>
    <output>{props.resourceAddress}</output>
    <button onClick={() => { props.onNativeUnavailable(); props.onNativeUnavailable() }}>Native unavailable</button>
    <button onClick={() => { tab.actions.close() }}>Close native preview</button>
  </article>
}

function NativeAction(props: PropsRuntime<'sidebar.right.tab.document.office.native.action'>) {
  return <button data-native-action-tab={props.useTabInfo().tab.id}>Native presentation</button>
}

export const inject = ['slots']

/** @param ctx - Fixture-owned native contribution and observations. */
export function apply(ctx: Context): void {
  const probe: Probe = { attempts: [], retired: [] }
  ctx.provide('officeNativeFixture', probe)
  ctx.slots.inject('sidebar.right.tab.document.office.native', () => ctx.slots.register({
    name: 'sidebar.right.tab.document.office.native', inject: () => ({ probe }),
  }, Native))
  ctx.slots.inject('sidebar.right.tab.document.office.native.action', () => ctx.slots.register({
    name: 'sidebar.right.tab.document.office.native.action',
  }, NativeAction))
}
