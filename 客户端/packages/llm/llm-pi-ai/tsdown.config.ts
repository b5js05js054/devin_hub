import { defineConfig } from 'tsdown'

// The two published entries must load without a private shared chunk.
export default defineConfig(['index', 'provider-row'].map(name => ({
  entry: [`lib/types/${name}.js`],
  outDir: 'lib',
  format: ['esm'] as const,
  outputOptions: { codeSplitting: false },
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
})))
