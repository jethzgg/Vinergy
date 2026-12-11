import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5185'

export default defineConfig({
  testDir: './tests',
  testMatch: 'pwa-build.spec.js',
  use: { baseURL, channel: process.env.PLAYWRIGHT_CHANNEL },
  webServer: {
    command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 5185 --strictPort',
    url: baseURL,
  },
})
