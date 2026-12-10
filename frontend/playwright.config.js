import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5183'
const backend = 'http://127.0.0.1:8013'

export default defineConfig({
  testDir: './tests',
  testIgnore: /fullstack-.*\.spec\.js/,
  use: { baseURL, channel: process.env.PLAYWRIGHT_CHANNEL, reducedMotion: 'reduce' },
  webServer: [
    {
      cwd: '../backend',
      command: 'python -m uvicorn app.main:app --host 127.0.0.1 --port 8013 --no-access-log',
      url: backend + '/health',
      env: { DATABASE_URL: '', CORS_ORIGINS: baseURL },
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5183 --strictPort',
      url: baseURL,
      env: {
        VITE_GOGODUK_STYLE_URL: 'https://map.gogoduk.com/styles/osm-bright/style.json',
        VITE_API_BASE_URL: backend + '/api/v1',
      },
    },
  ],
})
