/** Types for the shipped, uncompiled browser module and its dictionaries. */
import type { ClientModuleLoaderTarget } from '@deepseek-ai/dsh-client-modules/client'

declare global {
  interface Window {
    __ModuleLoader__: ClientModuleLoaderTarget
  }
}
export type BuiltinPromptsKey =
  | 'infinite.title' | 'infinite.description' | 'infinite.status.next' | 'infinite.status.running'
  | 'gpt.title' | 'gpt.description'
  | 'loading' | 'unavailable' | 'readonly' | 'saving' | 'rejected' | 'failed'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'builtin-prompts': BuiltinPromptsKey
  }
}
