import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      /*
       * `prompt`, non `autoUpdate` (ticket 157). Con `autoUpdate` il worker nuovo prende il
       * controllo e la pagina si ricarica **da sola**: se stavi guardando un turno che
       * scorre, la risposta sparisce a metà. Con `prompt` l'evento `needRefresh` arriva a
       * `core/pwa/useAppUpdate.ts`, che mostra la striscia «nuova versione disponibile» — e
       * la ricarica parte quando la premi tu, o quando nessuno sta streammando.
       * `injectRegister: null` perché la registrazione la fa l'app (niente doppio script).
       */
      registerType: "prompt",
      injectRegister: null,
      includeAssets: ["icons/apple-touch-icon.png", "push-sw.js"],
      manifest: {
        // `id` esplicito: la PWA installata si aggiorna invece di creare una seconda icona
        // (senza `id` il browser identifica l'app con `start_url`, che qui non cambia).
        id: "/",
        name: "FuegoLAB",
        short_name: "FuegoLAB",
        description: "Assistenti personali e moduli operativi",
        lang: "it",
        // Splash PWA = --bg-canvas chiaro di A2.2 (core/theme/tokens.css)
        theme_color: "#f6f3ec",
        background_color: "#f6f3ec",
        display: "standalone",
        orientation: "portrait",
        start_url: "/",
        scope: "/",
        icons: [
          {
            src: "/icons/apple-touch-icon.png",
            sizes: "180x180",
            type: "image/png",
          },
          {
            src: "/icons/icon-192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "/icons/icon-512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "/icons/icon-512-maskable.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        shortcuts: [
          {
            name: "Libri",
            short_name: "Libri",
            url: "/books",
            icons: [
              {
                src: "/icons/icon-192.png",
                sizes: "192x192",
                type: "image/png",
              },
            ],
          },
        ],
      },
      workbox: {
        /*
         * Il service worker generato da Workbox importa `web/public/push-sw.js` (ticket
         * 193): i due eventi del Web Push — `push` e `notificationclick` — vivono lì,
         * così l'aggiornamento PWA (`core/pwa/useAppUpdate.ts`) non cambia di una riga.
         */
        importScripts: ["push-sw.js"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        /*
         * Il renderer dei widget (React + i componenti di OpenUI) è un chunk lazy da
         * ~2,2 MB: non deve entrare nel precache, o la PWA se lo scaricherebbe
         * all'installazione e la build fallirebbe sul limite di 2 MiB. Si scarica alla
         * prima apertura di un widget e poi lo tiene la cache HTTP del browser.
         */
        globIgnores: [
          "**/OpenUIRenderer-*.js",
          "**/OpenUIRenderer-*.css",
          // mermaid è self-hosted (~3,5 MB) e si carica solo se un documento ha un
          // diagramma: non deve entrare nel precache della PWA all'installazione.
          "**/vendor/mermaid.min.js",
        ],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.pathname === "/api" || url.pathname.startsWith("/api/"),
            handler: "NetworkOnly",
          },
        ],
      },
    }),
  ],
  /*
   * OpenUI è pesante e in dev veniva servito modulo per modulo: migliaia di richieste
   * (una per icona lucide) e il primo render di un widget arrivava dopo secondi, il che
   * rendeva impossibile capire se il codice nuovo fosse attivo. Pre-bundlato diventa uno
   * o due file.
   */
  optimizeDeps: {
    include: [
      "@openuidev/react-lang",
      "@openuidev/react-ui/genui-lib",
      "@openuidev/react-ui",
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        // Sovrascrivibile per far girare due worktree in parallelo (porte diverse): il
        // default resta quello di sempre.
        target: process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3000",
        changeOrigin: true,
      },
    },
  },
});
