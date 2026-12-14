import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: 'ENTcord — Подготовка к ЕНТ',
        short_name: 'ENTcord',
        description: 'Конспекты, практика и пробные экзамены для подготовки к ЕНТ.',
        id: '/',
        start_url: '/',
        scope: '/',
        lang: 'ru',
        display: 'standalone',
        theme_color: '#7751ed',
        background_color: '#f8f8fc',
        icons: [
          { src: '/entcord-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/entcord-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/entcord-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/admin\//, /^\/static\//],
        globPatterns: ['**/*.{js,css,html,png,svg,webp,woff2}'],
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
