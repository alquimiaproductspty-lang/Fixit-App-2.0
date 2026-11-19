import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import {APP_VERSION} from './src/config/version';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: null, // Managed in usePWAUpdate for accurate lifecycle, focus/visibility checks and controlled reload
        includeAssets: [
          'favicon.ico',
          'favicon-32x32.png',
          'favicon-16x16.png',
          'apple-touch-icon.png',
          'android-chrome-192x192.png',
          'android-chrome-512x512.png',
          'icon.svg',
          'fixit-icon.svg',
          'fixit-logo.svg',
          'fixit-logo.png',
        ],
        manifest: {
          id: '/',
          name: 'FIXIT - Soluciones para tu hogar',
          short_name: 'FIXIT',
          description: 'Servicios residenciales de plomería, electricidad, reparaciones del hogar y pintura en Ciudad de Panamá con precios estándar FIXIT.',
          theme_color: '#0b2046',
          background_color: '#0b2046',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          scope: '/',
          lang: 'es-PA',
          dir: 'ltr',
          categories: ['lifestyle', 'utilities', 'business'],
          icons: [
            {
              src: '/fixit-logo.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/fixit-logo.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          cacheId: `fixit-v${APP_VERSION}`,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          // Exclude HTML from precache so navigation requests use NetworkFirst below
          globPatterns: ['**/*.{js,css,ico,png,svg,woff,woff2}'],
          navigateFallback: null,
          runtimeCaching: [
            {
              // Network-First for HTML/navigation requests so installed mobile PWAs always load latest deploys
              urlPattern: ({ request }) => request.mode === 'navigate' || request.destination === 'document',
              handler: 'NetworkFirst',
              options: {
                cacheName: `fixit-pages-v${APP_VERSION}`,
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24, // 24h offline fallback
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Do NOT cache any API routes
              urlPattern: /^\/api\/.*/i,
              handler: 'NetworkOnly',
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: false,
      watch: null,
    },
  };
});
