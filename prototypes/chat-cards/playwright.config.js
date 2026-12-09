import { defineConfig } from '@playwright/test'

const bypass = '127.0.0.1,localhost'
process.env.NO_PROXY = process.env.NO_PROXY ? `${process.env.NO_PROXY},${bypass}` : bypass
process.env.no_proxy = process.env.no_proxy ? `${process.env.no_proxy},${bypass}` : bypass

const port = process.env.PLAYWRIGHT_PORT || '5185'
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: './tests',
  use: { baseURL, channel: process.env.PLAYWRIGHT_CHANNEL, reducedMotion: 'reduce' },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
  },
})
