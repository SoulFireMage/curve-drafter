import { defineConfig } from '@playwright/test';

// Tests run against the production build. Two shapes of a Tab S8 screen, less Chrome's own bars.
const tablet = { deviceScaleFactor: 2, hasTouch: true };
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: process.env.CI ? 4 : 8,
  timeout: 20_000,
  use: { baseURL: 'http://localhost:4173/', browserName: 'chromium' },
  projects: [
    { name: 'portrait', use: { ...tablet, viewport: { width: 800, height: 1130 } } },
    { name: 'landscape', use: { ...tablet, viewport: { width: 1280, height: 650 } } },
  ],
  webServer: { command: 'npm run preview -- --port 4173 --strictPort', url: 'http://localhost:4173/', reuseExistingServer: false },
});
