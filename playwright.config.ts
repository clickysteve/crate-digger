import { defineConfig } from '@playwright/test';

/** Drives the built app in Chromium with the archives mocked. `npm run test:e2e` builds first. */
export default defineConfig({
  testDir: 'test/e2e',
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5217',
    viewport: { width: 1440, height: 900 },
    launchOptions: { ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  webServer: { command: 'vite preview --port 5217 --strictPort', url: 'http://localhost:5217', reuseExistingServer: false },
});
