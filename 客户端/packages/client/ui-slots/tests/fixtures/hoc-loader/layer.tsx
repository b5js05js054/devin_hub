/** Test-only external contribution whose inject face comes from cordis.yml. */
import type { Context } from '@deepseek-ai/cordis'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './frame.tsx'

function Layer({ label, children, prefix }: PropsRuntime<'hoc.loader.body'> & { prefix: string }) {
  return <article aria-label={`${prefix}: ${label}`}>{children}</article>
}

export const inject = ['slots']

export function apply(ctx: Context, config: { prefix: string }): void {
  ctx.slots.inject('hoc.loader.body', () => ctx.slots.register({
    name: 'hoc.loader.body', id: 'loader-decoration', key: 'code',
    inject: () => ({ prefix: config.prefix }),
  }, Layer))
}
