/** Browser-safe execution-host identities and public metadata. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Registry-issued execution host identity. */
export type EnvironmentId = Branded<'EnvironmentId'>

/** Public execution host metadata, without connection settings or provider objects. */
export interface EnvironmentInfo {
  readonly id: EnvironmentId
  readonly label: string
  readonly kind: 'local' | 'ssh'
}
