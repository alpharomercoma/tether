import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  // Two peers must connect through a public relay and then negotiate WebRTC; that is
  // slower and less predictable than a normal page assertion.
  timeout: 90_000,
  expect: { timeout: 45_000 },
  // These tests pair two contexts through a shared relay room. Running files in
  // parallel makes relay load, not the code, the thing under test.
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
  },
  webServer: {
    // Plain HTTP on localhost: a secure context without the self-signed certificate
    // that the LAN dev server needs and that headless Chromium would reject.
    command: 'npx vite --host localhost --port 4173 --strictPort',
    env: { TETHER_NO_TLS: 'true' },
    url: 'http://localhost:4173/e2e-harness.html',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
