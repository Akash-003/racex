import { defineConfig } from 'vite';

// base './' lets the build run from any sub-path (GitHub Pages, artifact hosting).
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
