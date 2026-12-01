/** Effect-owned IDE commands routed through the application shortcut registry. */
import type { Context } from '@deepseek-ai/cordis'
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'

/** Operations whose current target belongs to the mounted IDE page. */
export type IdeCommand = 'quickOpen' | 'searchContent' | 'save' | 'close' | 'sendSelection'
/** Resolves synchronously before a shortcut consumes input. */
export type IdeCommandResolver = (command: IdeCommand) => ReturnType<ShortcutCommand['resolve']>

/**
 * Register commands for this plugin lifetime; the page binds its current local target.
 * @param ctx - injected application services.
 * @param t - IDE copy.
 * @returns page binding with an identity-safe disposer.
 */
export function installIdeShortcuts(ctx: Context, t: TranslateNS<'ide'>): (resolve: IdeCommandResolver) => () => void {
  let current: IdeCommandResolver | undefined
  const definitions = [
    { command: 'quickOpen', label: 'quickOpen', code: 'KeyP', desktop: ['primary', 'shift'], web: ['primary', 'alt', 'shift'] },
    { command: 'searchContent', label: 'searchContent', code: 'KeyF', desktop: ['primary', 'shift'], web: ['primary', 'alt', 'shift'] },
    { command: 'save', label: 'save', code: 'KeyS', desktop: ['primary'], web: ['primary', 'alt'] },
    { command: 'close', label: 'closeActiveTab', code: 'KeyW', desktop: ['primary', 'shift'], web: ['primary', 'alt', 'shift'] },
    { command: 'sendSelection', label: 'sendSelection', code: 'KeyL', desktop: ['primary', 'alt'], web: ['primary', 'alt'] },
  ] as const
  for (const definition of definitions) ctx.effect(() => ctx.shortcuts.register({
    id: `ide.${definition.command}` as ShortcutCommandId, label: () => t(definition.label), aliases: ['ide', definition.command],
    defaults: {
      'desktop:macos': { code: definition.code, modifiers: definition.desktop },
      'desktop:windows': { code: definition.code, modifiers: definition.desktop },
      'desktop:linux': { code: definition.code, modifiers: definition.desktop },
      'web:macos': { code: definition.code, modifiers: definition.web },
      'web:windows': { code: definition.code, modifiers: definition.web },
    },
    regions: ['page', 'editable'], modals: [],
    resolve: () => {
      if (ctx.layout.panelInfo.getSnapshot().activePanelId !== ('ide' as MainPanelId)) return { status: 'pass' }
      return current?.(definition.command) ?? { status: 'blocked', reason: t('noEditor') }
    },
  }), `ui-editor: ${definition.command}`)
  return (resolve) => {
    current = resolve
    return () => { if (current === resolve) current = undefined }
  }
}
