import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    shim: 'src/shim.ts',
    client: 'src/client.ts',
    plugins: 'src/plugins/index.ts',
    'adapters/keychain': 'src/adapters/keychain.ts',
  },
  format: ['esm'],
  platform: 'neutral',
  target: 'es2022',
  outDir: 'dist',
  clean: true,
  dts: true,
  sourcemap: true,
  fixedExtension: false,
  external: ['nitro-compat'],
})
