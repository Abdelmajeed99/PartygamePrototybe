/**
 * Builds everything that goes into the Android host APK's web assets:
 *
 *   dist/client/                 the unchanged React host client (vite build)
 *   dist/mobile/
 *     index.html, launcher.js    Capacitor launcher page ("Host a game")
 *     launcher.css
 *     nodejs/
 *       package.json, index.js   the unchanged Node server, bundled for nodejs-mobile
 *       client/                  copy of dist/client served by the embedded server
 *
 * `npx cap sync android` then copies `dist/mobile` into
 * `android/app/src/main/assets/public`, where the Capacitor Nodejs plugin finds
 * `public/nodejs` and the WebView finds the launcher page.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const VITE_BIN = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const CLIENT_DIR = path.join(root, 'dist', 'client');
const MOBILE_DIR = path.join(root, 'dist', 'mobile');
const NODE_PROJECT_DIR = path.join(MOBILE_DIR, 'nodejs');

function step(label) {
  console.log(`\n[build:mobile] ${label}`);
}

step('Building the browser client (vite build)');
const vite = spawnSync(process.execPath, [VITE_BIN, 'build'], { stdio: 'inherit', cwd: root });
if (vite.status !== 0) {
  process.exit(vite.status ?? 1);
}
if (!fs.existsSync(path.join(CLIENT_DIR, 'index.html'))) {
  console.error('[build:mobile] vite build did not produce dist/client/index.html');
  process.exit(1);
}

step('Preparing dist/mobile');
fs.rmSync(MOBILE_DIR, { recursive: true, force: true });
fs.mkdirSync(NODE_PROJECT_DIR, { recursive: true });

step('Bundling the Capacitor launcher page');
await build({
  entryPoints: [path.join(root, 'mobile', 'launcher', 'main.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020', 'chrome80'],
  outfile: path.join(MOBILE_DIR, 'launcher.js'),
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
});
fs.copyFileSync(path.join(root, 'mobile', 'launcher', 'index.html'), path.join(MOBILE_DIR, 'index.html'));
fs.copyFileSync(path.join(root, 'mobile', 'launcher', 'launcher.css'), path.join(MOBILE_DIR, 'launcher.css'));

step('Bundling the Node server for the embedded nodejs-mobile runtime');
// import.meta.url is used at module load by src/server/index.ts to compute its
// default client directory. The bundled output is CommonJS, so define it via a
// banner computed from __filename before any bundled module runs. The embedded
// entry always passes an explicit clientDir, so only the computation matters.
await build({
  entryPoints: [path.join(root, 'mobile', 'server-entry.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node24',
  outfile: path.join(NODE_PROJECT_DIR, 'index.js'),
  external: ['bridge', 'bufferutil', 'utf-8-validate'],
  define: { 'import.meta.url': '__partyImportMetaUrl' },
  banner: {
    js: "const __partyImportMetaUrl = require('node:url').pathToFileURL(__filename).href;",
  },
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
});

fs.writeFileSync(
  path.join(NODE_PROJECT_DIR, 'package.json'),
  `${JSON.stringify(
    {
      name: 'party-host-runtime',
      version: '1.0.0',
      private: true,
      description: 'Party Platform server bundled for the embedded nodejs-mobile runtime',
      main: 'index.js',
    },
    null,
    2,
  )}\n`,
);

step('Copying the built client into the embedded project');
fs.cpSync(CLIENT_DIR, path.join(NODE_PROJECT_DIR, 'client'), { recursive: true });

function dirSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? dirSize(full) : fs.statSync(full).size;
  }
  return total;
}

const kb = (bytes) => `${(bytes / 1024).toFixed(0)} kB`;
console.log(`[build:mobile] launcher.js ${kb(fs.statSync(path.join(MOBILE_DIR, 'launcher.js')).size)}`);
console.log(`[build:mobile] nodejs/index.js ${kb(fs.statSync(path.join(NODE_PROJECT_DIR, 'index.js')).size)}`);
console.log(`[build:mobile] dist/mobile ${kb(dirSize(MOBILE_DIR))} total`);
console.log('[build:mobile] done');
