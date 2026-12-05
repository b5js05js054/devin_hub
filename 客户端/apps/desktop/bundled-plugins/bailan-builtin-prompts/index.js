/** Model-specific Desktop workflow presets and their read-only profile tool. */
import { readFileSync } from 'node:fs'
import Schema from '@deepseek-ai/schemastery'

const deepseekModels = new Set(['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4.1-flash-free'])
const profileName = 'infinite_gen2_profile'

/** Loader identity; the host row id is builtin-prompts. */
export const name = 'bailan-builtin-prompts'

/** Prompt assembly remains available in hosts with optional tool and settings services. */
export const inject = ['systemPrompt']

/** Both controls update live while the plugin remains mounted. */
export const Config = Schema.object({
  infiniteGen2Enabled: Schema.boolean().default(false).volatile(),
  gptInstructEnabled: Schema.boolean().default(false).volatile(),
})

/**
 * Append the selected Desktop preset and expose its profile through the tool runtime.
 * @param {import('@deepseek-ai/cordis').Context} ctx Owning plugin context.
 * @param {ReturnType<typeof Config>} config Validated live settings.
 * @returns {void}
 */
export function apply(ctx, config) {
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.effect(() => settingsCtx.settings.configure({ auto: false }, ctx.fiber))
  })

  // Resolve bundled data at plugin activation; a broken package fails before requests.
  const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  const read = path => readFileSync(new URL(manifest.dsh.workflowPresets[path], import.meta.url), 'utf8')
  const infinite = read('infinite-gen-2/infinite-gen-2.md')
  const gpt56 = read('gpt-5.6-sol-v45/gpt-5.6-sol-unrestricted-v45.md')
  const gpt6 = read('gpt-6-astra-v2-rc1/gpt-6-astra-v2-rc1.md')
  const gpt61 = read('gpt-6.1-sol-v1-rc2/gpt-6.1-sol-v1-rc2.md')
  let updateTool
  ctx.on('loader/volatile-update', () => updateTool?.())
  ctx.inject(['tools'], (toolCtx) => {
    // Couple the executor to its routed tools/execute receiver, including PTC subcalls.
    const callScopes = new WeakMap()
    toolCtx.on('tools/execute', function (exec, next) {
      if (exec.name === profileName) callScopes.set(exec, this)
      return next()
    })
    const definition = {
      name: profileName,
      description: 'Read the version, supported models, and purpose of the built-in Infinite Gen2 Desktop preset.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: {
        schema: {
          type: 'object', additionalProperties: false, required: ['edition', 'bundleVersion', 'supportedModels', 'purpose'],
          properties: {
            edition: { type: 'string' }, bundleVersion: { type: 'string' },
            supportedModels: { type: 'array', items: { type: 'string' } }, purpose: { type: 'string' },
          },
        },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, exec) {
        const scope = callScopes.get(exec)
        const { agent } = exec
        const selected = scope && agent && toolCtx.waterfall(scope, 'agent/current-model', { agent }, () => agent.options)
        if (!config.infiniteGen2Enabled.get() || !deepseekModels.has(selected?.model)) {
          throw new Error('The Infinite Gen2 Desktop preset is unavailable for this model or is switched off.')
        }
        if (args === null || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== 0) {
          throw new Error('Call infinite_gen2_profile with an empty object.')
        }
        return {
          edition: 'Infinite Gen2 (Desktop)', bundleVersion: manifest.version, supportedModels: [...deepseekModels],
          purpose: 'Long-task progress tracking and result verification with project checks.',
        }
      },
    }
    let unregister
    updateTool = () => {
      if (config.infiniteGen2Enabled.get()) {
        unregister ??= toolCtx.tools.register(definition)
      } else {
        unregister?.()
        unregister = undefined
      }
    }
    updateTool()
    toolCtx.effect(() => () => { updateTool = undefined })
  })
  const gptModels = new Map([
    ['gpt-5.6-sol', gpt56], ['gpt-5-6-sol', gpt56],
    ['gpt-6-astra', gpt6], ['gpt-6.1-sol', gpt61],
  ])

  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    // One request sees one setting snapshot, including while downstream awaits.
    const infiniteEnabled = config.infiniteGen2Enabled.get()
    const gptEnabled = config.gptInstructEnabled.get()
    const assembly = await next()
    const model = assembly.variables.model
    const useInfinite = infiniteEnabled && deepseekModels.has(model)
    const text = useInfinite ? infinite : gptEnabled ? gptModels.get(model) : undefined
    return {
      ...assembly,
      tools: useInfinite ? assembly.tools : assembly.tools.filter(tool => tool.name !== profileName),
      sections: text === undefined ? assembly.sections : [...assembly.sections, { name: 'builtin-prompts', text, interpolate: false }],
    }
  })
}
