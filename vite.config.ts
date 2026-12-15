import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// version.json beside the page: the game checks it to offer "a new version is ready" (src/ui/update.ts)
const VERSION = /VERSION = '([^']+)'/.exec(readFileSync('src/config.ts', 'utf8'))![1];
const versionFile = { name: 'version-json', generateBundle(this: any) { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: VERSION }) }); } };

// base './' so the build works from any GitHub Pages sub-path (https://<user>.github.io/<repo>/)
export default defineConfig({
  base: './',
  plugins: [versionFile],
  // two pages: the game, and the admin page (admin.html, its own small bundle)
  build: { target: 'es2020', assetsInlineLimit: 8192, rollupOptions: { input: { main: 'index.html', admin: 'admin.html' } } },
  test: { environment: 'node' },
} as any);
