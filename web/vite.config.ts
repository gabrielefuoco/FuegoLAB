import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// TODO(ticket 031): aggiungere VitePWA con registerType: "autoUpdate" e NetworkOnly su /api/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3000",
        changeOrigin: true,
      },
    },
  },
});
