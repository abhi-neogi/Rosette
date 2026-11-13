// The iOS and Android apps (Capacitor): the built web app (dist/) runs inside a WebView, and talks to a Rosette
// server over the network (see src/api/client.ts).
//
//   pnpm app:sync        build the web app and copy it into android/ and ios/
//   pnpm app:android     ...then build a debug APK (android/app/build/outputs/apk/debug/app-debug.apk)
//
// The app id is what the stores know the app by: change it before publishing, never after.

import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.rosette.guitar',
  appName: 'Rosette',
  webDir: 'dist',
  server: {
    // The app's own pages are served as http://localhost on Android (https://localhost is the default). While the
    // server is a computer on the home Wi-Fi it's plain http, and an https page may not play audio from an http
    // address (Chrome upgrades it to https, which fails). localhost still counts as secure, so the microphone
    // works. Hosted (module 12) the server is https and this can go back to the default.
    androidScheme: 'http',
  },
  ios: {
    contentInset: 'never',
  },
};

export default config;
