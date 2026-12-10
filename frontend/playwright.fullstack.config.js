import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const baseURL = 'http://127.0.0.1:5184'
const backend = 'http://127.0.0.1:8014'

function resolveBackendPython() {
  const candidates = [
    path.resolve(__dirname, '../backend/.venv/Scripts/python.exe'),
    path.resolve(__dirname, '../backend/.venv/bin/python'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return `"${candidate}"`
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3'
}

export default defineConfig({
  testDir: './tests',
  testMatch: /fullstack-.*\.spec\.js/,
  workers: 1,
  fullyParallel: false,
  use: { baseURL, channel: process.env.PLAYWRIGHT_CHANNEL, reducedMotion: 'reduce' },
  webServer: [
    {
      cwd: '../backend',
      command: `${resolveBackendPython()} -m uvicorn app.main:app --host 127.0.0.1 --port 8014 --no-access-log`,
      url: backend + '/health',
      env: {
        DATABASE_URL: process.env.TEST_DATABASE_URL || '',
        SESSION_SECRET: process.env.SESSION_SECRET || 'vinergy-fullstack-e2e-test-secret-0123456789',
        COOKIE_SECURE: 'false',
        CORS_ORIGINS: baseURL,
        EXPIRY_WORKER_ENABLED: 'false',
      },
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5184 --strictPort',
      url: baseURL,
      env: {
        VITE_GOGODUK_STYLE_URL: 'https://map.gogoduk.com/styles/osm-bright/style.json',
        VITE_API_BASE_URL: backend + '/api/v1',
      },
    },
  ],
})
