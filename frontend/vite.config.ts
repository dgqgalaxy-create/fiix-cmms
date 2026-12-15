import { hostname } from 'node:os'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  server: {
    // Hostnames del Header "Host" permitidos en Vite (dev / preview).
    // El nombre de esta máquina en la red local, cualquier máquina MagicDNS de Tailscale (".ts.net")
    // y los que se agreguen en VITE_ALLOWED_HOSTS (separados por comas).
    allowedHosts: [
      hostname().toLowerCase(),
      '.ts.net',
      ...(process.env.VITE_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
    ],
    // Sin proxy a la API: en DEV axios usa hostname:3000 directo (ver resolveBackendUrl).
    // Así las subidas grandes (zip import) no pasan por el proxy de Vite.
  },
  build: {
    chunkSizeWarningLimit: 3000, // KB — evita confundir el warning de Vite con el fallo de Workbox
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) {
            // El helper de precarga de Vite lo usa el paquete inicial para los
            // lazy chunks: va a vendor-react (ya en la ruta crítica) para no
            // arrastrar vendor-pdf en la primera carga.
            if (id.includes('vite/preload-helper')) return 'vendor-react';
            return;
          }
          if (id.includes('xlsx') || id.includes('sheetjs')) return 'vendor-xlsx';
          if (id.includes('recharts') || id.includes('d3-')) return 'vendor-charts';
          if (id.includes('jspdf') || id.includes('html2canvas')) return 'vendor-pdf';
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/scheduler/') ||
            id.includes('react-router') ||
            // Dependencias compartidas por el shell y por recharts: si caen en
            // vendor-charts, el paquete inicial las importa desde ahí y el
            // navegador descarga todo el chunk de gráficas al abrir la app.
            id.includes('eventemitter3') ||
            id.includes('use-sync-external-store') ||
            id.includes('react-is') ||
            id.includes('/clsx/') ||
            id.includes('es-toolkit')
          ) {
            return 'vendor-react';
          }
        },
      },
    },
  },
  plugins: [
    react(), 
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'brand/manvik-app-180.png', 'brand/manvik-app-32.png'],
      manifest: {
        name: 'Manvik',
        short_name: 'Manvik',
        description: 'Gestor de mantenimiento industrial',
        theme_color: '#ffffff',
        start_url: '/home',
        icons: [
          { src: 'brand/manvik-app-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'brand/manvik-app-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'brand/manvik-app-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ]
      },
      workbox: {
        // Bundle JS ~2.5 MB; default Workbox limit is 2 MiB and fails the build
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5 MiB
        // Activar SW nuevo de inmediato (evita tabs eternas con APP_VERSION vieja)
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Handlers push / notificationclick
        importScripts: ['/push-sw.js'],
        // SPA: si el servidor no contesta el HTML, no colgar F5 minutos — usar shell en caché.
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api/, /^\/uploads/, /^\/socket\.io/],
        // Cache API + navegación
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'pages-shell',
              networkTimeoutSeconds: 5,
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Solo GET: no cachear datos autenticados (listas OT/stock).
            // NetworkOnly no admite networkTimeoutSeconds (eso es solo NetworkFirst).
            urlPattern: ({ url, request }) =>
              request.method === 'GET' &&
              /\/(api|socket\.io)\//i.test(url.pathname),
            handler: 'NetworkOnly',
          }
        ]
      }
    })
  ],
})
