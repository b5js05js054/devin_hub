/** Browser entry for the shared configuration declarations; Client Modules owns their runtime. */
export type * from '../types.ts'

/** The shared declarations install no second configuration service. */
export function apply(): void {}
