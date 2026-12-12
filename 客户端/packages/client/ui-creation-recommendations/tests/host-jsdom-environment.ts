/** Render real Client controls without applying browser asset transforms to the in-process Host. */
import { builtinEnvironments, type Environment } from 'vitest/runtime'

export default {
  ...builtinEnvironments.jsdom,
  name: 'host-jsdom',
  viteEnvironment: 'ssr',
} satisfies Environment
