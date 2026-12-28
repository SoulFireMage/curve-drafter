import { defineConfig } from 'vitest/config';

// Relative base lets the build run from any GitHub Pages path.
export default defineConfig({
  base: './',
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
