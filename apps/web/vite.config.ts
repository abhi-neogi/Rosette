import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the API runs on :8787 (FastAPI) and Vite forwards /api to it, so the browser sees one origin.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true, // reachable from a phone on the same Wi-Fi, for testing on a real device
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
  // OpenSheetMusicDisplay (~1.2 MB) is its own chunk, loaded only when the sheet music view opens
  build: { chunkSizeWarningLimit: 1300 },
  test: { environment: 'jsdom', globals: true },
});
