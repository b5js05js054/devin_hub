/** Settings controls and conversation status for Host-owned built-in prompt preferences. */
window.__ModuleLoader__.load({
  id: 'bailan-builtin-prompts',
  factory: (require) => {
    const { createElement: h } = /** @type {typeof import('react')} */ (require('react'))
    const { Switch } = /** @type {typeof import('@deepseek-ai/dsh-client-ui-primitives')} */ (require('@deepseek-ai/dsh-client-ui-primitives'))
    const { createSnapshotStore } = /** @type {typeof import('@deepseek-ai/dsh-client-store')} */ (require('@deepseek-ai/dsh-client-store'))

    /** @typedef {import('./locales/types.js').BuiltinPromptsKey} LocaleKey */
    /** @typedef {{ infiniteGen2Enabled: boolean, gptInstructEnabled: boolean }} Settings */
    /** @typedef {import('@deepseek-ai/dsh-client-ui-settings/client').ConfigForm<Settings>} PromptConfig */
    /** @typedef {'infiniteGen2Enabled' | 'gptInstructEnabled'} Field */
    /** @typedef {{ pending: boolean, error: 'rejected' | 'failed' | null }} WriteState */
    /** @typedef {{ hooks: { config: PromptConfig, write: import('@deepseek-ai/dsh-client-store').ObservableSnapshot<WriteState> }, field: Field, titleKey: LocaleKey, descriptionKey: LocaleKey, setEnabled: (enabled: boolean) => Promise<void> }} Injected */
    /** @typedef {import('@deepseek-ai/dsh-client-ui-slots').PropsRuntime<'settings.general.item'> & import('@deepseek-ai/dsh-client-ui-slots').PropsLocale<'builtin-prompts'> & import('@deepseek-ai/dsh-client-ui-slots').InjectFace<Injected>} RowProps */

    /** @typedef {import('@deepseek-ai/dsh-client-ui-model-selection/client').ModelDirectoryState} ModelState */
    /** @typedef {{ hooks: { config: PromptConfig, model: import('@deepseek-ai/dsh-client-store').ObservableSnapshot<ModelState>, hostConfirmed: import('@deepseek-ai/dsh-client-store').ObservableSnapshot<boolean> } }} DockInjected */
    /** @typedef {import('@deepseek-ai/dsh-client-ui-slots').PropsRuntime<'conversation.input.dock'> & import('@deepseek-ai/dsh-client-ui-slots').PropsLocale<'builtin-prompts'> & import('@deepseek-ai/dsh-client-ui-slots').InjectFace<DockInjected>} DockProps */

    /** @satisfies {Record<LocaleKey, string>} */
    const zh = {
      'infinite.title': '无限二代',
      'infinite.status.next': '无限二代已开启，下次请求生效。',
      'infinite.status.running': '会话运行中。',
      'infinite.description': '适用于 DeepSeek，下一次请求生效。',
      'gpt.title': 'GPT Instruct',
      'gpt.description': '当前支持 gpt-5.6-sol 稳定版与 gpt-6-astra、gpt-6.1-sol 预发布版，下一次请求生效。',
      loading: '正在加载设置…',
      unavailable: '此设置当前不可用。',
      readonly: '当前设置不可写。',
      saving: '正在保存…',
      rejected: '更改未被接受，已显示当前设置，请重试。',
      failed: '无法确认更改是否保存，请检查连接后重试。',
    }
    /** @satisfies {Record<LocaleKey, string>} */
    const en = {
      'infinite.title': 'Infinite Gen 2',
      'infinite.status.next': 'Infinite Gen 2 is enabled for the next request.',
      'infinite.status.running': 'Session running.',
      'infinite.description': 'Applies to DeepSeek. Takes effect on the next request.',
      'gpt.title': 'GPT Instruct',
      'gpt.description': 'Currently supports gpt-5.6-sol stable and gpt-6-astra, gpt-6.1-sol pre-release versions. Takes effect on the next request.',
      loading: 'Loading settings…',
      unavailable: 'This setting is currently unavailable.',
      readonly: 'These settings are read-only.',
      saving: 'Saving…',
      rejected: 'The change was not accepted. Current settings are shown. Please retry.',
      failed: 'Could not confirm whether the change was saved. Check the connection and retry.',
    }

    /** @param {RowProps} props @returns the controlled native settings row. */
    function PromptRow({ useConfig, useWrite, field, titleKey, descriptionKey, setEnabled, t }) {
      const snapshot = useConfig(value => value)
      const write = useWrite(value => value)
      const status = write.pending ? 'saving'
        : snapshot.status === 'loading' ? 'loading'
          : snapshot.status === 'unavailable' ? 'unavailable'
            : !snapshot.writable ? 'readonly' : null
      const disabled = write.pending || snapshot.status !== 'ready' || !snapshot.writable
      return h('div', { className: 'builtin-prompts-row', 'aria-busy': write.pending },
        h('div', { className: 'builtin-prompts-text' },
          h('div', { className: 'builtin-prompts-title' }, t(titleKey)),
          h('div', { className: 'builtin-prompts-description' }, t(descriptionKey)),
          status === null ? null : h('div', { className: 'builtin-prompts-description', role: 'status' }, t(status)),
          write.error === null ? null : h('div', { className: 'builtin-prompts-description', role: 'alert' }, t(write.error))),
        h('div', { className: 'builtin-prompts-control' }, h(Switch, {
          checked: snapshot.value?.[field] === true,
          disabled,
          label: t(titleKey),
          title: status === null ? t(descriptionKey) : t(status),
          onChange: next => { void setEnabled(next) },
        })))
    }

    const deepseekModels = new Set(['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4.1-flash-free'])

    /** @param {DockProps} props @returns the accepted preset status above the composer. */
    function InfiniteStatus({ session, useConfig, useModel, useProjection, useHostConfirmed, t }) {
      const confirmed = useHostConfirmed(value => value)
      const enabled = useConfig(s => s.status === 'ready' && s.value?.infiniteGen2Enabled === true)
      const supported = useModel(s => s.status === 'ready' && s.routable === true
        && s.current !== null && deepseekModels.has(s.current.model))
      // Addressed child Sessions can inherit a different route from the catalog default.
      const hasOwnModel = useProjection('modelSelection', selection => selection?.next != null)
      if (!confirmed || !enabled || !supported || (session.subagent !== null && !hasOwnModel)) return null
      return h('div', { className: 'builtin-prompts-infinite-status', role: 'status', 'aria-label': t('infinite.title') },
        t('infinite.status.next'), session.running ? ' ' + t('infinite.status.running') : null)
    }

    /** @param {import('@deepseek-ai/cordis').Context} ctx @returns whether this Host has confirmed the settings. */
    function watchSettingsConfirmation(ctx) {
      const mirror = ctx.configForms.describe()
      const confirmed = createSnapshotStore(mirror.getSnapshot().error === null)
      /** @type {Promise<void> | undefined} */
      let refreshing
      const publish = () => confirmed.set(refreshing === undefined && mirror.getSnapshot().error === null)
      ctx.effect(() => {
        const unsubscribe = mirror.subscribe(publish)
        return () => { refreshing = undefined; unsubscribe() }
      })
      ctx.on('connection/reset', async () => {
        // ConfigForms keeps the previous values during its refresh. Join the provider's in-flight read.
        const read = mirror.ensure()
        refreshing = read
        publish()
        await read
        if (refreshing !== read) return
        refreshing = undefined
        publish()
      })
      return confirmed
    }

    /** @param {import('@deepseek-ai/cordis').Context} ctx */
    function apply(ctx) {
      /** @type {PromptConfig} */
      const form = ctx.configForms.get('builtin-prompts')
      ctx.effect(() => ctx.locale.register('builtin-prompts', { zh, en }))
      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-builtin-prompts', '')
        style.textContent = [
          '.builtin-prompts-row { display:flex; align-items:center; justify-content:space-between; gap:24px; padding:16px 0; border-bottom:0.5px solid var(--dsw-alias-border-l2); }',
          '.builtin-prompts-text { min-width:0; overflow-wrap:anywhere; }',
          '.builtin-prompts-title { font-size:14px; line-height:20px; }',
          '.builtin-prompts-description { margin-top:4px; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }',
          '.builtin-prompts-control { flex-shrink:0; }',
          '.builtin-prompts-infinite-status { box-sizing:border-box; width:min(calc(100% - 2 * var(--dsh-composer-side-clearance)), var(--dsh-composer-card-max-width)); margin:0 auto; padding-inline:var(--dsh-composer-dock-inset); overflow-wrap:anywhere; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }',
        ].join(' ')
        document.head.append(style)
        return () => { style.remove() }
      })
      ctx.inject(['modelDirectories'], scope => {
        const hostConfirmed = watchSettingsConfirmation(scope)
        scope.slots.inject('conversation.input.dock', () => scope.slots.register({
          name: 'conversation.input.dock', id: 'builtin-prompts.infinite-status', order: 10, locale: 'builtin-prompts',
          inject: sessionId => ({ hooks: { config: form, model: scope.modelDirectories.directoryFor(sessionId).store, hostConfirmed } }),
        }, InfiniteStatus))
      })
      /** @type {{ field: Field, titleKey: LocaleKey, descriptionKey: LocaleKey }[]} */
      const rows = [
        { field: 'infiniteGen2Enabled', titleKey: 'infinite.title', descriptionKey: 'infinite.description' },
        { field: 'gptInstructEnabled', titleKey: 'gpt.title', descriptionKey: 'gpt.description' },
      ]
      for (const [index, row] of rows.entries()) {
        // The operation and its snapshot share the plugin lifetime across slot redeclarations.
        const write = createSnapshotStore(/** @type {WriteState} */ ({ pending: false, error: null }))
        ctx.slots.inject('settings.general.item', () => ctx.slots.register({
          name: 'settings.general.item', id: 'builtin-prompts.' + row.field, order: 60 + index,
          locale: 'builtin-prompts',
          inject: /** @returns {Injected} */ () => ({
            ...row,
            hooks: { config: form, write },
            setEnabled: async enabled => {
              const snapshot = form.getSnapshot()
              if (write.getSnapshot().pending || snapshot.status !== 'ready' || !snapshot.writable) return
              write.set({ pending: true, error: null })
              /** @type {WriteState['error']} */
              let error = null
              try {
                if (!await form.set(row.field, enabled)) error = 'rejected'
              } catch (_transportFailure) {
                error = 'failed'
              } finally {
                write.set({ pending: false, error })
              }
            },
          }),
        }, PromptRow))
      }
    }

    return { name: 'bailan-builtin-prompts', inject: ['slots', 'locale', 'configForms'], apply }
  },
})
