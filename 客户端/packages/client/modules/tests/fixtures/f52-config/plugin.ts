/** Public and private fields used by the file-based F52 Loader composition. */
import z from '@deepseek-ai/schemastery'

export const Config = z.object({
  label: z.string().default('public-default').volatile(),
  credentials: z.string().role('secret').default('default-secret').volatile(),
  ordinary: z.string().default('host-only'),
  details: z.object({
    visible: z.string().default('visible-default'),
    password: z.string().role('secret').default('nested-default-secret'),
  }).default({ visible: 'visible-default', password: 'nested-default-secret', undeclared: 'not-approved' }).volatile(),
})

/** The Host owns these references; its browser peer receives only the projected fields. */
export function apply(): void {}
