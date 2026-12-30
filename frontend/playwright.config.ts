import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { defineConfig, devices } from '@playwright/test'

const WEB_PORT = 3100
// Réglable : un autre programme peut déjà occuper 8765 sur la machine.
const API_PORT = Number(process.env.E2E_API_PORT ?? 8765)
const PREVIEW_PORT = 3101
// Liens d'invitation créés par le back-end e2e (`musix invite --no-email`), lus par les tests.
process.env.E2E_INVITES_DIR ??= join(tmpdir(), 'musix-e2e-invites')

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Deux à la fois : au-delà, un seul Mac (API + Vite + deux navigateurs) sature et les tests
  // échouent par manque de temps, pas par bug (constaté : charge 90, échecs aléatoires).
  workers: 2,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--mute-audio'] } },
      testIgnore: /offline\.spec/,
    },
    // iPhone = cible prioritaire : WebKit en viewport mobile.
    // La bulle « écran d'accueil » (D-073) est déjà fermée : elle couvrirait le bas des pages.
    {
      name: 'iphone-webkit',
      use: {
        ...devices['iPhone 15'],
        storageState: {
          cookies: [],
          origins: [
            {
              origin: `http://localhost:${String(WEB_PORT)}`,
              localStorage: [{ name: 'musx-install-hint', value: 'never' }],
            },
          ],
        },
      },
      testIgnore: /offline\.spec/,
    },
    // Hors ligne : il faut l'app compilée (service worker), servie à part (D-046).
    {
      name: 'offline-chromium',
      testMatch: /offline\.spec/,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: `http://localhost:${String(PREVIEW_PORT)}`,
        launchOptions: { args: ['--mute-audio'] },
      },
    },
  ],
  webServer: [
    {
      command: '../scripts/e2e-backend.sh',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: {
        E2E_API_PORT: String(API_PORT),
        E2E_WEB_PORT: String(WEB_PORT),
        E2E_INVITES_DIR: process.env.E2E_INVITES_DIR,
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm exec vite --port ${WEB_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${WEB_PORT}`,
      env: { MUSIX_API_URL: `http://127.0.0.1:${API_PORT}`, VITE_MUTE_AUDIO: '1' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm exec vite build --outDir dist-e2e --emptyOutDir && pnpm exec vite preview --outDir dist-e2e --port ${String(PREVIEW_PORT)} --strictPort --bypass-lock`,
      url: `http://localhost:${String(PREVIEW_PORT)}`,
      env: { MUSIX_API_URL: `http://127.0.0.1:${String(API_PORT)}`, VITE_MUTE_AUDIO: '1' },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
})
