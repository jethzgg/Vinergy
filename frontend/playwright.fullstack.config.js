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
      command: `${resolveBackendPython()} -m uvicorn auth_e2e_app:app --app-dir tests --host 127.0.0.1 --port 8014 --no-access-log --no-proxy-headers`,
      url: backend + '/health',
      env: {
        DATABASE_URL: process.env.TEST_DATABASE_URL || '',
        SESSION_SECRET: process.env.SESSION_SECRET || 'vinergy-fullstack-e2e-test-secret-0123456789',
        COOKIE_SECURE: 'false',
        FRONTEND_ORIGIN: baseURL,
        GOOGLE_REDIRECT_URI: backend + '/api/v1/auth/google/callback',
        GOOGLE_CLIENT_ID: 'browser-test-client.apps.googleusercontent.com',
        GOOGLE_CLIENT_SECRET: 'browser-test-provider-fixture',
        GOOGLE_OAUTH_ENABLED: 'true',
        CORS_ORIGINS: baseURL,
        EXPIRY_WORKER_ENABLED: 'false',
      },
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5184 --strictPort',
      url: baseURL,
      env: {
        VITE_MAP_STYLE_URL: '',
        VITE_API_BASE_URL: backend + '/api/v1',
      },
    },
  ],
})
