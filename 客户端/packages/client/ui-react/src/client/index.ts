/** Enroll the current shell's React references through the ordinary Client Loader. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-modules/client'
import type { SharedReactModules } from '../modules.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The same library references that the shell seeds for every Client bundle. */
    uiReact: SharedReactModules
  }
}

/** Enrollment reads the page-owned module system, never a module-global instance. */
export const inject = ['modules']

/**
 * Enroll the five existing shared library identities for this activation.
 * @param ctx - Page context with the current module table.
 * @returns After the references are available to injected consumers.
 */
export async function apply(ctx: Context): Promise<void> {
  const [react, jsx, dom, client, virtual] = await Promise.all(
    ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@tanstack/react-virtual']
      .map(id => ctx.modules.import(id, '', {})),
  )
  ctx.reflect.provide('uiReact', { react, 'react/jsx-runtime': jsx, 'react-dom': dom,
    'react-dom/client': client, '@tanstack/react-virtual': virtual } as SharedReactModules)
}
