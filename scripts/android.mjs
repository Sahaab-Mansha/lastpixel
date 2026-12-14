// Builds the Android app.
//
//   node scripts/android.mjs            web build + copy into android/ (then open Android Studio)
//   node scripts/android.mjs apk        + debug APK  -> build/the-last-pixel-debug.apk
//   node scripts/android.mjs release    + signed Play Store bundle -> build/the-last-pixel.aab
//
// The multiplayer server address is baked in at build time:
//   SERVER=wss://play.example.com node scripts/android.mjs release
// For testing on your own Wi-Fi with `npm run server` on this computer (debug
// builds only):
//   SERVER=ws://192.168.1.20:8787 node scripts/android.mjs apk

import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] || 'sync';
if (!['sync', 'apk', 'release'].includes(mode)) {
  console.error('usage: node scripts/android.mjs [sync|apk|release]');
  process.exit(1);
}
const server = process.env.SERVER || process.env.VITE_SERVER_URL || '';
const run = (cmd, cwd = root, env = {}) => execSync(cmd, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });

if (server && !/^wss?:\/\/[^\s]+$/.test(server)) {
  console.error(`SERVER must look like wss://host or ws://host:port (got "${server}")`);
  process.exit(1);
}
const lan = server.startsWith('ws://');
if (mode === 'release' && !server.startsWith('wss://')) {
  console.error('A release build needs a secure server address: SERVER=wss://your-server node scripts/android.mjs release');
  process.exit(1);
}
if (!server) console.warn('\n[android] No SERVER set: solo play works, online modes will not find a server.\n');

// 1. Web build with the server address baked in
run('npx vite build', root, { VITE_SERVER_URL: server });

// 2. Copy it into the Android project
run('npx cap sync android');

// Testing against ws:// on your Wi-Fi: let the app's secure page open an
// insecure socket (debug builds also allow cleartext, see app/src/debug).
if (lan) {
  const cfgPath = path.join(root, 'android/app/src/main/assets/capacitor.config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  cfg.android = { ...cfg.android, allowMixedContent: true };
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  console.log(`[android] LAN test build: online modes use ${server}`);
}

// 3. Gradle
const out = path.join(root, 'build');
mkdirSync(out, { recursive: true });
const gradle = (task) => run(`${process.platform === 'win32' ? 'gradlew.bat' : './gradlew'} ${task}`, path.join(root, 'android'));
if (mode === 'apk') {
  gradle('assembleDebug');
  const apk = path.join(out, 'the-last-pixel-debug.apk');
  copyFileSync(path.join(root, 'android/app/build/outputs/apk/debug/app-debug.apk'), apk);
  console.log(`\n[android] debug APK: ${apk}`);
} else if (mode === 'release') {
  if (!existsSync(path.join(root, 'android/keystore.properties'))) {
    console.error('Missing android/keystore.properties (see README, "Android app")');
    process.exit(1);
  }
  gradle('bundleRelease');
  const aab = path.join(out, 'the-last-pixel.aab');
  copyFileSync(path.join(root, 'android/app/build/outputs/bundle/release/app-release.aab'), aab);
  console.log(`\n[android] Play Store bundle: ${aab}`);
} else {
  console.log('\n[android] synced. Open the android/ folder in Android Studio, or run with "apk".');
}
