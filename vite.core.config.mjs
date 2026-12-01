import { defineConfig } from 'vite';

/** Builds the shared core the Windows companion runs: one classic script that sets `SHCore`. */
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2020',
    minify: false,
    lib: { entry: 'src/companion-core.ts', formats: ['iife'], name: 'SHCoreBundle', fileName: () => 'companion-core.js' }
  }
});
