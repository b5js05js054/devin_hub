import { defineConfig } from 'tsdown'

/** Build the Host entry while preserving workspace dependency identities. */
export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] : [{
  entry: ['lib/types/index.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
}])
