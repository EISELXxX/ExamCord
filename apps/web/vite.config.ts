import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: 'Orbit — Подготовка к ЕНТ',
        short_name: 'Orbit',
        start_url: '/',
        scope: '/',
        lang: 'ru',
        display: 'standalone',
        theme_color: '#7751ed',
        background_color: '#f8f8fc',
        icons: [192, 512].map((n) => ({
          src: '/icon-' + n + '.png',
          sizes: n + 'x' + n,
          type: 'image/png',
        })),
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/admin\//, /^\/static\//],
        globPatterns: ['**/*.{js,css,html,png,webp,woff2}'],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8024',
      '/admin': 'http://127.0.0.1:8024',
      '/static': 'http://127.0.0.1:8024',
    },
  },
})
