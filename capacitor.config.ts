import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Android host app packaging.
 *
 * The same React host client and the same Node/TypeScript server that run with
 * `npm run dev` on a laptop are bundled into the APK. Capacitor itself loads a
 * small launcher page from `dist/mobile`; once the host taps "Host a game" the
 * WebView navigates to the embedded Node server at http://127.0.0.1:3000.
 *
 * `dist/mobile` is produced by `npm run build:mobile` (client bundle + Node
 * project + launcher page) and copied into the APK by `npx cap sync android`.
 */
const config: CapacitorConfig = {
  appId: 'com.partyplatform.host',
  appName: 'Party Host',
  webDir: 'dist/mobile',
  server: {
    // The host UI is served over plain HTTP from the loopback interface and
    // phones on the LAN connect to http://<lan-ip>:3000.
    cleartext: true,
    allowNavigation: ['127.0.0.1', 'localhost'],
  },
  android: {
    allowMixedContent: true,
  },
  plugins: {
    Nodejs: {
      nodeDir: 'nodejs',
      startMode: 'auto',
    },
  },
};

export default config;
