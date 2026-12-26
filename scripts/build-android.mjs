/**
 * One-command Android build:
 *   node scripts/build-android.mjs             -> assembleDebug
 *   node scripts/build-android.mjs assembleRelease
 *
 * 1. Builds the unchanged client + launcher + embedded Node project (dist/mobile)
 * 2. `npx cap sync android` copies them and refreshes Capacitor's plugin/config assets
 * 3. Runs the Gradle wrapper in android/ (assembleDebug by default)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = path.join(root, 'android');
const capCli = path.join(root, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor');

function run(label, command, args, options = {}) {
  console.log(`\n[build:android] ${label}`);
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    cwd: options.cwd ?? root,
    shell: options.shell ?? false,
    env: process.env,
  });
  if (result.error) {
    console.error(`[build:android] ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('build:mobile', process.execPath, [path.join(root, 'scripts', 'build-mobile.mjs')]);
run('cap sync android', process.execPath, [capCli, 'sync', 'android']);

const gradleTasks = process.argv.slice(2);
if (gradleTasks.length === 0) gradleTasks.push('assembleDebug');

if (process.platform === 'win32') {
  const command = ['gradlew.bat', ...gradleTasks].join(' ');
  run(`gradlew ${gradleTasks.join(' ')}`, process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], {
    cwd: androidDir,
  });
} else {
  run(`./gradlew ${gradleTasks.join(' ')}`, path.join(androidDir, 'gradlew'), gradleTasks, {
    cwd: androidDir,
  });
}

const apk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
if (gradleTasks.includes('assembleDebug')) {
  console.log(
    fs.existsSync(apk)
      ? `\n[build:android] APK ready: ${apk} (${(fs.statSync(apk).size / (1024 * 1024)).toFixed(1)} MB)`
      : '\n[build:android] Warning: expected APK not found at ' + apk,
  );
}
