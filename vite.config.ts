import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages serves a project site under /<repo>/. Dev and preview stay at root.
const base = process.env.GITHUB_PAGES === 'true' ? '/tether/' : '/'

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    // WebRTC and getUserMedia (QR scanning) both require a secure context. localhost is
    // exempt, but the phone reaches the dev server by LAN IP, which is not — so dev has
    // to be HTTPS. The cert is self-signed; accept the warning once on the phone.
    // The e2e run opts out: it only ever uses localhost, which is already a secure
    // context, and headless Chromium would reject the self-signed certificate.
    ...(process.env.TETHER_NO_TLS === 'true' ? [] : [basicSsl()]),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Tether',
        short_name: 'Tether',
        description: 'Send files and messages straight between your own devices.',
        theme_color: '#0b0b0f',
        background_color: '#0b0b0f',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // The app shell must work with no network at all — the offline hotspot case.
        navigateFallback: `${base}index.html`,
      },
    }),
  ],
  server: {
    // Expose on the LAN so the phone can reach the dev server.
    host: true,
  },
  test: {
    environment: 'jsdom',
    // Node 25+ has its own localStorage global, which hides jsdom's
    execArgv: ['--no-experimental-webstorage'],
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/setup.ts'],
  },
})
