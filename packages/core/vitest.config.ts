import { defineConfig } from 'vitest/config';

// MusicXML is read with the browser's DOMParser; jsdom provides the same API in tests.
export default defineConfig({
  test: { environment: 'jsdom', globals: true, testTimeout: 120_000 },
});
