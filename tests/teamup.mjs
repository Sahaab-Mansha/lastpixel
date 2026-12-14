// Team Up end-to-end test: starts the real multiplayer server (with test-only
// debug commands enabled), opens two separate browser sessions on the
// production build and plays a match through the real network: lobby,
// private room code, movement sync, pickups, deposits, revive, boss, victory.
//
// Usage: npm run build && npm run test:teamup   (SHOTS=/dir saves screenshots)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', 'dist');
const shots = process.env.SHOTS || null;
const chrome = process.env.CHROME || '/usr/bin/google-chrome';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const WS_PORT = Number(process.env.TEST_WS_PORT || 8797);

let failures = 0;
const ok = (cond, label) => {
  console.log(`  ${cond ? 'ok ' : 'FAIL'} ${label}`);
  if (!cond) failures++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// --- static file server for dist/
const web = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(root, url === '/' ? 'index.html' : url);
  if (!file.startsWith(root) || !fs.existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => web.listen(0, r));
const base = `http://127.0.0.1:${web.address().port}/?server=ws://127.0.0.1:${WS_PORT}`;

// --- game server
const srv = spawn(process.execPath, [path.join(here, '..', 'server', 'index.js')], {
  env: { ...process.env, PORT: String(WS_PORT), LP_DEBUG: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((resolve, reject) => {
  srv.stdout.on('data', (d) => /server on/i.test(String(d)) && resolve());
  srv.on('exit', (c) => reject(new Error(`server exited ${c}`)));
  setTimeout(resolve, 1500);
});

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: [
    '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ],
});

const errors = [];
async function openClient(name) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  await page.goto(base);
  await page.waitForFunction(() => window.__lastPixel && document.querySelector('#screen-menu:not(.hidden)'), { timeout: 15000 });
  await page.click('#screen-menu [data-action="modes"]');
  await page.click('#screen-modes [data-action="lobby"]');
  await page.click('#lobby-name', { clickCount: 3 });
  await page.type('#lobby-name', name);
  return page;
}
const shot = async (page, file) => shots && page.screenshot({ path: path.join(shots, file) });

// Read the game state a client sees
const view = (page) =>
  page.evaluate(() => {
    const { game, net } = window.__lastPixel;
    const sc = game.scene.getScene('TeamUp');
    if (!sc || !sc.sys.isActive() || !sc.latest) return { active: false };
    const avatars = {};
    for (const [id, st] of sc.latest.players) avatars[id] = { x: st.x, y: st.y, down: st.down, carried: st.colors.length, hp: st.hp };
    const shown = {};
    for (const [id, av] of sc.avatars) shown[id] = { x: av.x ?? av.view?.x, y: av.y ?? av.view?.y };
    const pix = [...sc.pixels.values()].map((p) => ({ x: p.x ?? p.img?.x, y: p.y ?? p.img?.y }));
    const enemies = [...sc.latest.enemies.values()].map((e) => ({ kind: e.kind, x: e.x, y: e.y, flags: e.flags }));
    return {
      active: true,
      myId: net.id,
      me: { x: sc.pred.x, y: sc.pred.y },
      avatars,
      shown,
      pct: sc.recon.percent,
      pixels: pix.length,
      pix,
      enemies,
      phase: sc.latest.ph,
    };
  });
const debug = (page, msg) => page.evaluate((m) => window.__lastPixel.net.send({ t: 'debug', ...m }), msg);

try {
  console.log('Lobby');
  const a = await openClient('Alpha');
  const b = await openClient('Bravo');
  await a.click('#screen-lobby [data-action="create"]');
  await a.waitForFunction(() => /^[A-Z2-9]{4}$/.test(document.querySelector('#lobby-room-code').textContent.trim()), { timeout: 5000 });
  const code = await a.$eval('#lobby-room-code', (e) => e.textContent.trim());
  ok(true, `private room created (${code})`);
  await b.type('#lobby-code', code);
  await b.click('#screen-lobby [data-action="join"]');
  await a.waitForFunction(() => window.__lastPixel.net.room?.players?.length === 2, { timeout: 5000 });
  ok(true, 'second player joins by code');
  const startHiddenForGuest = await b.$eval('#lobby-start', (e) => e.disabled || e.classList.contains('hidden') || getComputedStyle(e).display === 'none');
  ok(startHiddenForGuest, 'only the host can start');
  // Host picks match settings; the guest sees them but cannot change them
  const pick = async (page, row, btn, key, value) => {
    await page.$eval(`#lobby-settings .lrow:nth-child(${row}) .seg button:nth-child(${btn})`, (el) => el.click());
    await page.waitForFunction((k, v) => window.__lastPixel.net.room?.settings?.[k] === v, { timeout: 3000 }, key, value);
  };
  await pick(a, 1, 1, 'time', 300); // 5 MIN
  await pick(a, 3, 2, 'enemies', 'few'); // FEW enemies
  await b.waitForFunction(() => { const s = window.__lastPixel.net.room?.settings; return s && s.time === 300 && s.enemies === 'few'; }, { timeout: 3000 });
  ok(true, 'host settings reach the guest (5 MIN, FEW enemies)');
  const guestLocked = await b.$eval('#lobby-settings', (e) => e.classList.contains('locked') && [...e.querySelectorAll('button')].every((x) => x.disabled));
  ok(guestLocked, 'guest sees settings read-only');
  const shownOn = await b.$$eval('#lobby-settings button.on', (els) => els.map((e) => e.textContent).join(','));
  ok(shownOn === '5 MIN,NORMAL,FEW', `guest view shows the chosen options (${shownOn})`);
  await a.evaluate(() => window.__lastPixel.net.send({ t: 'settings', settings: { time: 12345, enemies: 'lots' } }));
  await wait(300);
  const sane = await a.evaluate(() => JSON.stringify(window.__lastPixel.net.room.settings));
  ok(sane === JSON.stringify({ time: 300, pixels: 'normal', enemies: 'few' }), 'server rejects invalid settings');
  await pick(a, 3, 3, 'enemies', 'normal'); // back to NORMAL enemies for the rest of the test
  await shot(a, 'tu-lobby.png');

  await a.click('#lobby-start');
  await Promise.all([a, b].map((p) => p.waitForFunction(() => {
    const sc = window.__lastPixel.game.scene.getScene('TeamUp');
    return sc && sc.sys.isActive() && sc.latest;
  }, { timeout: 10000 })));
  ok(true, 'match starts on both clients');
  await wait(1500);
  let va = await view(a);
  let vb = await view(b);
  ok(Object.keys(va.avatars).length === 2 && Object.keys(vb.avatars).length === 2, 'both clients see 2 players');
  ok(va.pixels > 50 && va.pixels === vb.pixels, `pixels synced (${va.pixels} / ${vb.pixels})`);
  ok(Math.abs(va.pct - vb.pct) < 1e-9, 'reconstruction synced');
  const timeLeft = await a.$eval('#hud-time', (e) => e.textContent);
  ok(/^4:5\d$/.test(timeLeft), `match uses the 5 minute setting (${timeLeft} left)`);
  await debug(a, { cmd: 'calm' });
  await debug(b, { cmd: 'calm' });

  console.log('Movement');
  const aId = va.myId;
  const bId = vb.myId;
  const startX = va.me.x;
  await a.bringToFront();
  await a.keyboard.down('KeyD');
  await wait(900);
  await a.keyboard.up('KeyD');
  await wait(600);
  va = await view(a);
  vb = await view(b);
  ok(va.me.x - startX > 120, `local prediction moves (${(va.me.x - startX).toFixed(0)}px)`);
  ok(Math.abs(va.me.x - va.avatars[aId].x) < 6, `server agrees with prediction (Δ${Math.abs(va.me.x - va.avatars[aId].x).toFixed(1)}px)`);
  ok(Math.abs(vb.shown[aId].x - va.me.x) < 12, `teammate sees the move (Δ${Math.abs(vb.shown[aId].x - va.me.x).toFixed(1)}px)`);

  console.log('Pickups & deposits');
  const target = va.pix.reduce((best, p) => (!best || Math.hypot(p.x - va.me.x, p.y - va.me.y) < Math.hypot(best.x - va.me.x, best.y - va.me.y) ? p : best), null);
  await debug(a, { cmd: 'tp', x: target.x, y: target.y });
  await wait(600);
  va = await view(a);
  ok(va.avatars[aId].carried >= 1, `pixel picked up (${va.avatars[aId].carried} carried)`);
  vb = await view(b);
  ok(vb.pixels === va.pixels, 'pickup removed on teammate screen');
  const pct0 = va.pct;
  await debug(a, { cmd: 'fill' });
  await debug(a, { cmd: 'tp', x: 32 * 32 + 16, y: 18 * 32 + 16 });
  await wait(2000);
  va = await view(a);
  vb = await view(b);
  ok(va.avatars[aId].carried === 0, 'deposit empties the carried pixels');
  ok(va.pct > pct0, `shared reconstruction rises (${(pct0 * 100).toFixed(1)}% → ${(va.pct * 100).toFixed(1)}%)`);
  ok(Math.abs(va.pct - vb.pct) < 1e-9, 'both clients show the same world');
  await shot(a, 'tu-match.png');
  // Both tabs render in one headless GPU process; measure one with the other paused
  await b.evaluate(() => window.__lastPixel.game.loop.sleep());
  await wait(1500);
  const fps = await a.evaluate(() => window.__lastPixel.game.loop.actualFps);
  await b.evaluate(() => window.__lastPixel.game.loop.wake());
  ok(fps > 40, `client runs smoothly (${fps.toFixed(0)} fps, other tab paused)`);

  console.log('Safe zone & power-ups');
  await debug(a, { cmd: 'tp', x: 32 * 32 + 16 + 20, y: 18 * 32 + 16 });
  await wait(300);
  ok(await a.$eval('#hud-safe', (e) => !e.classList.contains('hidden')), 'HUD shows SAFE ZONE at a station');
  va = await view(a);
  const hp0 = va.avatars[aId].hp;
  await debug(a, { cmd: 'chaser' });
  await wait(1500);
  va = await view(a);
  ok(va.avatars[aId].hp === hp0, `enemy cannot hurt you at home (hp ${hp0} → ${va.avatars[aId].hp})`);
  const nearest = Math.min(...va.enemies.filter((e) => e.kind === 0).map((e) => Math.hypot(e.x - 1024, e.y - 576)));
  ok(nearest > 84, `enemy is pushed out of the home ring (${nearest.toFixed(0)}px from centre)`);
  await debug(a, { cmd: 'calm' });
  await debug(a, { cmd: 'power', type: 'speed' });
  await wait(400);
  const orbOnGuest = await b.evaluate(() => window.__lastPixel.game.scene.getScene('TeamUp').powerViews.orbs.size);
  ok(orbOnGuest >= 1, 'power-up orb visible to the teammate');
  va = await view(a);
  await debug(a, { cmd: 'tp', x: va.me.x + 30, y: va.me.y });
  await wait(500);
  const pw = await a.evaluate(() => { const sc = window.__lastPixel.game.scene.getScene('TeamUp'); return { p: sc.pred.power, t: sc.pred.powerT, hud: document.querySelector('#hud-power-label').textContent, shown: !document.querySelector('#hud-power').classList.contains('hidden') }; });
  ok(pw.p === 2 && pw.t > 8, `speed power picked up (${pw.t.toFixed(1)}s)`);
  ok(pw.shown && pw.hud === 'SPEED BOOST', 'HUD shows the active power');
  const bAura = await b.evaluate((id) => window.__lastPixel.game.scene.getScene('TeamUp').avatars.get(id).aura.ring.visible, aId);
  ok(bAura, 'teammate sees the power aura');
  // Speed boost moves farther, and prediction still agrees with the server
  va = await view(a);
  const sx0 = va.me.x;
  await a.bringToFront();
  await a.keyboard.down('KeyD');
  await wait(700);
  await a.keyboard.up('KeyD');
  await wait(500);
  va = await view(a);
  ok(va.me.x - sx0 > 160, `boosted movement (${(va.me.x - sx0).toFixed(0)}px in 0.7s)`);
  ok(Math.abs(va.me.x - va.avatars[aId].x) < 6, `prediction matches server with boost (Δ${Math.abs(va.me.x - va.avatars[aId].x).toFixed(1)}px)`);
  await shot(a, 'tu-power.png');

  console.log('Revive');
  await debug(b, { cmd: 'down' });
  await wait(500);
  va = await view(a);
  ok(va.avatars[bId].down, 'teammate goes down (seen by the other client)');
  const hudDown = await a.$eval('#team-panel', (e) => e.textContent);
  ok(/down|revive/i.test(hudDown) || hudDown.length > 0, 'team panel present');
  await debug(a, { cmd: 'tp', x: va.avatars[bId].x + 20, y: va.avatars[bId].y });
  await wait(2800);
  vb = await view(b);
  ok(!vb.avatars[bId].down && vb.avatars[bId].hp >= 1, `revived by teammate (hp ${vb.avatars[bId].hp})`);
  await shot(b, 'tu-revive.png');

  console.log('Boss & victory');
  await a.bringToFront();
  await debug(a, { cmd: 'pct', v: 0.76 });
  await a.waitForFunction(() => [...(window.__lastPixel.game.scene.getScene('TeamUp').latest?.enemies.values() || [])].some((e) => e.kind === 2), { timeout: 8000 });
  va = await view(a);
  ok(va.phase === 'boss' || va.enemies.some((e) => e.kind === 2), 'boss appears at 75%');
  const bossHud = await a.waitForSelector('#hud-boss:not(.hidden)', { timeout: 6000 }).then(() => true, () => false);
  if (!bossHud) console.log('   boss hud debug:', await a.evaluate(() => { const sc = window.__lastPixel.game.scene.getScene('TeamUp'); return JSON.stringify({ frame: window.__lastPixel.game.loop.frame, boss: [...sc.latest.enemies.values()].find((e) => e.kind === 2), cls: document.querySelector('#hud-boss').className }); }));
  ok(bossHud, 'boss health bar shown');
  await wait(2600); // boss spawn animation
  await shot(a, 'tu-boss.png');
  // Park the exposed boss next to the host and dash into it (retry if the dash misses)
  for (let tries = 0; tries < 4; tries++) {
    va = await view(a);
    await debug(a, { cmd: 'boss', x: va.me.x + 40, y: va.me.y });
    await wait(150);
    await a.keyboard.down('KeyD');
    await a.keyboard.press('Space');
    await wait(400);
    await a.keyboard.up('KeyD');
    const done = await a.waitForFunction(() => window.__lastPixel.game.scene.getScene('TeamUp').ended, { timeout: 2500 }).then(() => true, () => false);
    if (done) break;
    await wait(2000); // dash cooldown
  }
  for (const [n, p] of [['host', a], ['guest', b]]) {
    const shown = await p.waitForSelector('#screen-teamend:not(.hidden)', { timeout: 12000 }).then(() => true, () => false);
    if (!shown) console.log(`   ${n} end debug:`, await p.evaluate(() => { const sc = window.__lastPixel.game.scene.getScene('TeamUp'); return JSON.stringify({ state: window.__lastPixel.state, ended: sc?.ended, active: sc?.sys.isActive(), frame: window.__lastPixel.game.loop.frame, vis: document.visibilityState, screens: [...document.querySelectorAll('.screen:not(.hidden)')].map((e) => e.id) }); }));
    if (!shown) throw new Error(`end screen missing on ${n}`);
  }
  ok(true, 'match end screen on both clients');
  const sub = await b.$eval('#screen-teamend', (e) => e.textContent);
  ok(/alpha/i.test(sub) && /bravo/i.test(sub), 'end screen lists both players');
  const won = await b.evaluate(() => window.__lastPixel.net.lastEnd?.summary?.won ?? null);
  const title = await b.$eval('#teamend-sub', (e) => e.textContent);
  ok(won === true || /boss|restored|victory|fell/i.test(title), `team victory (${title.trim()})`);
  await wait(700);
  await shot(b, 'tu-end.png');

  console.log('Back to lobby & leave');
  await a.click('#screen-teamend [data-action="mplobby"]');
  await a.waitForSelector('#screen-lobby:not(.hidden)', { timeout: 3000 });
  ok(true, 'back to lobby');
  await b.click('#screen-teamend [data-action="mpleave"]');
  await a.waitForFunction(() => window.__lastPixel.net.room?.players?.length === 1, { timeout: 5000 });
  ok(true, 'leaving updates the room for the host');
  const typed = await a.evaluate(() => {
    const el = document.querySelector('#lobby-code');
    return !!el;
  });
  ok(typed, 'lobby inputs available after a match');

  console.log('Quick match');
  const c = await openClient('Charlie');
  const d = await openClient('Delta');
  await c.click('#screen-lobby [data-action="quick"]');
  await c.waitForFunction(() => window.__lastPixel.net.room?.public === true, { timeout: 5000 });
  await d.click('#screen-lobby [data-action="quick"]');
  await d.waitForFunction(() => window.__lastPixel.net.room?.players?.length === 2, { timeout: 5000 });
  const sameRoom = (await c.evaluate(() => window.__lastPixel.net.room.code)) === (await d.evaluate(() => window.__lastPixel.net.room.code));
  ok(sameRoom, 'quick match puts both players in the same public room');
  ok(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (e) {
  console.log(`  FAIL ${e.message}`);
  if (errors.length) console.log(errors.join('\n'));
  failures++;
} finally {
  await browser.close();
  srv.kill();
  web.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
