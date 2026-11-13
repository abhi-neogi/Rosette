import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the API runs on :8787 (FastAPI) and Vite forwards /api to it, so the browser sees one origin.
// ROSETTE_API points it elsewhere (a second copy running on other ports, for tests).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true, // reachable from a phone on the same Wi-Fi, for testing on a real device
    // changeOrigin off: the API sees the address the browser used (its same-site check and Google's return
    // address depend on it)
    proxy: { '/api': { target: process.env.ROSETTE_API ?? 'http://127.0.0.1:8787', changeOrigin: false } },
  },
  // OpenSheetMusicDisplay (~1.2 MB) is its own chunk, loaded only when the sheet music view opens
  build: { chunkSizeWarningLimit: 1300 },
  test: { environment: 'jsdom', globals: true },
});
