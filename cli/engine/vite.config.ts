import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The page behind `mslides`: the app's own store, layout engine and renderer without its interface. Not part of the app build.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  base: './',
  build: { outDir: '../../dist-cli/page', emptyOutDir: true, chunkSizeWarningLimit: 4000, target: 'esnext' },
});
