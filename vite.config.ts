import { defineConfig } from 'vite';

// base './' so the build works from any GitHub Pages sub-path (https://<user>.github.io/<repo>/)
export default defineConfig({
  base: './',
  // two pages: the game, and the admin page (admin.html, its own small bundle)
  build: { target: 'es2020', assetsInlineLimit: 8192, rollupOptions: { input: { main: 'index.html', admin: 'admin.html' } } },
  test: { environment: 'node' },
} as any);
