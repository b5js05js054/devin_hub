import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'

const emittedEntry = fileURLToPath(new URL('./lib/types/index.js', import.meta.url)).replaceAll('\\', '/')

/** Keep the Loader entry and compatibility helpers on the same emitted Team modules. */
export default defineConfig(({ env }, { rootConfig }) => env?.DSH_BUILD_FACE === 'client' ? { entry: '' } : {
  entry: ['lib/types/index.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  plugins: [rootConfig?.plugins, {
    name: 'agent-team-root-facade',
    renderChunk(_code, chunk) {
      if (!chunk.isEntry || chunk.facadeModuleId?.replaceAll('\\', '/') !== emittedEntry) return null
      return {
        code: 'export * from "./types/index.js";\nexport { default } from "./types/index.js";\n',
        map: null,
      }
    },
  }],
})
