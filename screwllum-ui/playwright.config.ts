import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4186'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.e2e.ts',
  workers: 2,
  use: {
    baseURL,
    channel: process.env.PW_CHANNEL || 'chrome',
    viewport: { width: 1440, height: 960 },
    trace: 'retain-on-failure',
  },
  webServer: { command: 'pnpm dev --port 4186 --strictPort', url: baseURL, reuseExistingServer: false },
})
