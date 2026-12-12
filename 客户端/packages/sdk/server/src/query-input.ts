/** Native SDK command selection over the receiving Agent's effective registry. */
import type { CommandDescriptor } from '@deepseek-ai/dsh-commands/types'

const definitions = {
  compact: '@deepseek-ai/dsh-command-compact', permission: '@deepseek-ai/dsh-permission-presets',
  plan: '@deepseek-ai/dsh-plan-mode', goal: '@deepseek-ai/dsh-command-goal',
} as const
const spellings = { 压缩: 'compact', 权限: 'permission', 计划: 'plan', 目标: 'goal' } as const

/**
 * Recognize supported first-party commands without interpreting other slash input.
 * @param text - original input; ordinary prompts retain it unchanged.
 * @param commands - receiving Agent's effective descriptors after scoped shadowing.
 * @returns the selected registered command line, or undefined for ordinary input.
 */
export function queryCommand(text: string, commands: readonly CommandDescriptor[]): string | undefined {
  const trimmed = text.trim()
  if (!trimmed.startsWith('/')) return undefined
  const separator = trimmed.search(/\s/u)
  const token = separator === -1 ? trimmed.slice(1) : trimmed.slice(1, separator)
  const canonical = Object.hasOwn(spellings, token) ? spellings[token as keyof typeof spellings] : token
  const identity = Object.hasOwn(definitions, canonical) ? definitions[canonical as keyof typeof definitions] : undefined
  const descriptor = commands.find(command => command.name === token)
    ?? (identity === undefined ? undefined : commands.find(command => command.definitionId === identity))
  if (descriptor === undefined) return undefined
  const builtin = (Object.keys(definitions) as (keyof typeof definitions)[]).find(key => definitions[key] === descriptor.definitionId)
  const rawInput = separator === -1 ? '' : trimmed.slice(separator).replace(/^[^\S \t\r\n]/u, ' ')
  if (builtin === 'compact' && separator === -1) return `/${descriptor.name}`
  if (builtin === 'permission' && separator !== -1) return `/${descriptor.name}${rawInput}`
  if (builtin === 'plan' || builtin === 'goal') return `/${descriptor.name}${rawInput}`
  return undefined
}
