import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import svgr from 'vite-plugin-svgr'

// https://vite.dev/config/
export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      '@': '/src',
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    svgr(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'ViviendasLeón Guatemala',
        short_name: 'ViviendasLeón',
        description:
          'Plataforma para la gestión y monitoreo de programas sociales de ViviendasLeón Guatemala',
        lang: 'es-GT',
        id: '/',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#3C6E8E',
        background_color: '#f1f6f9',
        icons: [
          {
            src: '/icons/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Mantener el bundle principal disponible sin conexion.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        globPatterns: [
          '**/*.{js,css,html,ico,png,svg,webp,woff,woff2}',
        ],
        navigateFallback: '/index.html',
        // Importar el manejador push sin reemplazar Workbox ni el cache offline.
        importScripts: ['/push-handler.js'],
      },
    }),
  ],
})
