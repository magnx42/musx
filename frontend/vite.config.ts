import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// En dev, Vite sert le front sur :3000 et relaie /api vers uvicorn (:8000).
// Même origine pour le navigateur : cookies SameSite=Strict et CSRF fonctionnent tels quels.
const apiTarget = process.env.MUSIX_API_URL ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icons/favicon.svg', 'icons/apple-touch-icon.png', 'robots.txt'],
      manifest: {
        id: '/',
        name: 'musX',
        short_name: 'musX',
        description: 'Lecteur musical privé avec automix',
        lang: 'fr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0b0920',
        theme_color: '#0b0920',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,svg,png,webmanifest}'],
        navigateFallback: '/index.html',
        // L'API et les médias ne passent jamais par le cache du SW (une redirection Cloudflare
        // Access mise en cache casserait l'app) ; le hors-ligne des médias arrive en phase 5.
        navigateFallbackDenylist: [/^\/api\//, /^\/media\//, /^\/robots\.txt$/],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        // Hors ligne (D-046) et notifications (D-040) : ajoutés au service worker généré.
        importScripts: ['/musx-sw.js'],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 3000,
    strictPort: true,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      '/media': { target: apiTarget, changeOrigin: false },
    },
  },
  // Banc d'essai : copie figée (`vite build --mode bench`) servie à part, l'API relayée comme en dev.
  preview: {
    port: 3000,
    strictPort: true,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      '/media': { target: apiTarget, changeOrigin: false },
    },
  },
})
