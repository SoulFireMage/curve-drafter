import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Writes the service worker, which lists every published file with its fingerprint. Cloudflare keeps .js files for four
 * hours, which would hold back every update, but not .mjs. Copies installed before that was known still ask for sw.js.
 */
function offline(): Plugin {
  const hash = (data: string | Uint8Array) => `sha256-${createHash('sha256').update(data).digest('base64')}`;
  return {
    name: 'offline',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const files = Object.values(bundle).map((f): [string, string] => [
          f.fileName === 'index.html' ? './' : f.fileName,
          hash(f.type === 'chunk' ? f.code : f.source),
        ]);
        for (const name of readdirSync('public')) files.push([name, hash(readFileSync(`public/${name}`))]);
        files.sort(([a], [b]) => (a < b ? -1 : 1));
        const worker = readFileSync('src/worker.js', 'utf8');
        const list = JSON.stringify(files);
        const version = createHash('sha256').update(worker + list).digest('hex').slice(0, 12);
        const source = worker.replace('__VERSION__', version).replace('__FILES__', () => list);
        for (const fileName of ['sw.mjs', 'sw.js']) this.emitFile({ type: 'asset', fileName, source });
      },
    },
  };
}

// Relative base lets the build run from any GitHub Pages path.
export default defineConfig({
  base: './',
  plugins: [offline()],
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
