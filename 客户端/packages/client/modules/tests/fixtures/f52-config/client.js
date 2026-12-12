window.__ModuleLoader__.load({
  id: '@deepseek-ai/f52-config-fixture',
  factory: () => ({
    apply(ctx, config) {
      const output = document.createElement('output')
      output.dataset.f52 = 'config'
      const render = () => { output.textContent = config.label.get() + ':' + config.details.get().visible }
      render()
      document.body.append(output)
      ctx.effect(() => config.label.subscribe(render))
      ctx.effect(() => config.details.subscribe(render))
      ctx.effect(() => () => output.remove())
    },
  }),
})
