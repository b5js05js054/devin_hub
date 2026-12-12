import { describe, expect, it } from 'vitest'
import { Config, resolveProfiles } from '../src/config.ts'
import { THINKING_TOKEN_BUDGET_FIELDS } from '../src/catalog.ts'

function configured(compat: Record<string, unknown>, api = 'openai-completions'): Config {
  return Config({ providers: { gateway: {
    api, baseURL: 'https://gateway.test/v1', models: [{ id: 'model' }], compat,
  } } })
}

function resolved(compat: Record<string, unknown>, api = 'openai-completions') {
  return resolveProfiles(structuredClone(configured(compat, api).providers.get()) as import('../src/config.ts').Options['providers']).get('gateway')?.piProvider?.getModels()[0]?.compat
}

describe('pi-ai gateway compatibility declarations', () => {
  it.each([
    ['requiresNonNullAssistantContent', true, 'openai-completions'],
    ['requiresToolsWithToolHistory', true, 'openai-completions'],
    ['promptCacheKeyMode', 'disabled', 'openai-completions'],
    ['promptCacheKeyMode', 'disabled', 'openai-responses'],
    ['supportsMessageThreads', false, 'anthropic-messages'],
  ])('preserves pi-ai 1.8 compatibility %s on %s', (field, value, api) => {
    expect(resolved({ [field]: value }, api)).toMatchObject({ [field]: value })
  })

  it.each(['google', 'google-vertex', 'mistral'])('preserves strict-tool compatibility on catalog route %s', (provider) => {
    const config = Config({ providers: { [provider]: { compat: { supportsStrictMode: false } } } })
    const profiles = resolveProfiles(structuredClone(config.providers.get()) as import('../src/config.ts').Options['providers'])
    const models = profiles.get(provider)?.piProvider?.getModels()
    expect(models?.length).toBeGreaterThan(0)
    expect(models?.every(model => model.compat !== undefined && 'supportsStrictMode' in model.compat && model.compat.supportsStrictMode === false)).toBe(true)
  })

  it('withholds catalog-owned Bedrock reasoning replay', () => {
    expect(() => resolveProfiles({ 'amazon-bedrock': { compat: { supportsReasoningReplay: false } as never } }))
      .toThrow(/which is not configurable here/)
  })

  it.each(THINKING_TOKEN_BUDGET_FIELDS)('preserves reasoning-budget field %s', (field) => {
    expect(resolved({ thinkingTokenBudgetField: field })).toMatchObject({ thinkingTokenBudgetField: field })
  })

  it.each([-2, 0, 2])('preserves scheduler priority %s', (priority) => {
    expect(resolved({ vllmPriority: priority })).toMatchObject({ vllmPriority: priority })
  })

  it('preserves a disabled Responses output-cap parameter', () => {
    expect(resolved({ supportsMaxOutputTokens: false }, 'openai-responses'))
      .toMatchObject({ supportsMaxOutputTokens: false })
  })

  it.each(['chatTemplateKwargs', 'chatTemplateArgs'])('accepts thinking.budget in %s', (field) => {
    const value = { budget: { $var: 'thinking.budget' } }
    expect(resolved({ [field]: value })).toMatchObject({ [field]: value })
  })

  it.each([
    { thinkingTokenBudgetField: 'unknown' },
    { vllmPriority: 'high' },
    { vllmPriority: 0.5 },
    { supportsMaxOutputTokens: 'false' },
    { chatTemplateKwargs: { budget: { $var: 'thinking.unknown' } } },
    { chatTemplateArgs: { budget: { $var: 'thinking.unknown' } } },
  ])('rejects invalid schema values: %j', (compat) => {
    expect(() => configured(compat)).toThrow()
  })

  it.each([
    { thinkingTokenBudgetField: 'thinking_budget' },
    { vllmPriority: 0 },
    { supportsMaxOutputTokens: false },
  ])('rejects fields on a protocol that cannot consume them: %j', (compat) => {
    expect(() => resolved(compat, 'anthropic-messages')).toThrow(/compat/)
  })

  it.each([
    'supportsMidConvoEffort', 'allowedFallbackModels', 'supportsMidConvoSystemMessages',
    'supportsMidConvoToolAdditions', 'supportsMidConvoToolChanges', 'sessionAffinityFormat',
  ])('withholds catalog-owned %s', (field) => {
    expect(() => resolved({ [field]: true }, 'anthropic-messages'))
      .toThrow(/which is not configurable here/)
  })

  it('withholds Mistral conversation capabilities', () => {
    expect(() => resolveProfiles({
      mistral: { compat: { supportsMidConvoSystemMessages: true } as never },
    }))
      .toThrow(/which is not configurable here/)
  })

  it('keeps generic additions absent unless configured', () => {
    expect(resolved({})).toBeUndefined()
  })
})
