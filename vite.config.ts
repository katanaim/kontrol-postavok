import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [
    react(),
    VitePWA({
      // Обновление ставится не само посреди работы: main.tsx применяет его, когда приложение скрыто.
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'sw-notify.js'],
      manifest: {
        name: 'Контроль поставок',
        short_name: 'Поставки',
        description: 'Контейнеры, заказы и задачи по импортным поставкам',
        lang: 'ru',
        theme_color: '#FFFFFF',
        background_color: '#FFFFFF',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Обработчик нажатия на уведомление; путь относительный — работает и под /kontrol-postavok/.
        importScripts: ['sw-notify.js'],
      },
    }),
  ],
});
