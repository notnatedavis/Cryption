//   vite.config.js
// 
// - `base` sets the deployment sub-path (used by GitHub Pages)
// - `@` alias points at the `js/` directory
// - Dev server opens the browser automatically on port 3000

import { defineConfig } from 'vite';
import path from 'path';

export default defineConfig({
  // Deploy sub-path — change to '/' for a root-hosted deployment.
  // Also determines where `public/` assets (including the bundled example
  // image) resolve at runtime via `import.meta.env.BASE_URL`.
  base: '/Cryption/',

  resolve: {
    alias: {
      '@': path.resolve(__dirname, './js'),
    },
  },

  server: {
    port: 3000,
    open: true,
  },

  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
});