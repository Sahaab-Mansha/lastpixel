// Rival end-to-end test: starts the real multiplayer server (with test-only
// debug commands enabled), opens browser sessions on the production build and
// plays a Rival match through the real network: mode-aware lobby, settings,
// separate cores, territory claims synced on both screens, deposits only at
// your own core, dash-checks, the Prism, the ending, and quick match keeping
// modes apart.
//
// Usage: npm run build && npm run test:rival   (SHOTS=/dir saves screenshots)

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
const WS_PORT = Number(process.env.TEST_WS_PORT || 8798);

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
async function openClient(name, mode = 'rival') {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  await page.goto(base);
  await page.waitForFunction(() => window.__lastPixel && document.querySelector('#screen-menu:not(.hidden)'), { timeout: 15000 });
  await page.click('#screen-menu [data-action="modes"]');
  await page.click(`#screen-modes [data-action="${mode === 'rival' ? 'rival' : 'lobby'}"]`);
  await page.click('#lobby-name', { clickCount: 3 });
  await page.type('#lobby-name', name);
  return page;
}
const shot = async (page, file) => shots && page.screenshot({ path: path.join(shots, file) });


// Read the Rival state a client sees
const view = (page) =>
  page.evaluate(() => {
    const { game, net } = window.__lastPixel;
    const sc = game.scene.getScene('Rival');
    if (!sc || !sc.sys.isActive() || !sc.latest) return { active: false };
    const players = {};
    for (const [id, st] of sc.latest.players) players[id] = { x: st.x, y: st.y, down: st.down, carried: st.colors.length, prism: st.prism };
    let owned = 0;
    let hash = 0;
    for (let i = 0; i < sc.owner.length; i++) {
      if (sc.owner[i]) owned++;
      hash = (hash * 31 + sc.owner[i] * (i + 1)) % 1000000007;
    }
    return {
      active: true,
      myId: net.id,
      me: { x: sc.pred.x, y: sc.pred.y },
      mySlot: sc.mySlot,
      myCore: sc.myCore,
      cores: sc.stations.map((s) => ({ x: s.x, y: s.y })),
      players,
      territory: [...sc.territory],
      owned,
      hash,
      restored: sc.recon.restoredCount,
      prism: sc.prism,
      matchTime: sc.matchTime,
      barHidden: document.querySelector('#hud-rival').classList.contains('hidden'),
      barLabel: document.querySelector('#hud-bar-label').textContent,
    };
  });
const debug = (page, msg) => page.evaluate((m) => window.__lastPixel.net.send({ t: 'debug', ...m }), msg);
const sum = (a) => a.reduce((x, y) => x + y, 0);

try {
  console.log('Lobby');
  const a = await openClient('Alpha');
  const b = await openClient('Bravo', 'teamup');
  const titleA = await a.$eval('#lobby-title', (e) => e.textContent);
  ok(titleA === 'RIVAL', `the Rival card opens the Rival lobby (${titleA})`);
  await a.click('#screen-lobby [data-action="create"]');
  await a.waitForFunction(() => /^[A-Z2-9]{4}$/.test(document.querySelector('#lobby-room-code').textContent.trim()), { timeout: 5000 });
  const code = await a.$eval('#lobby-room-code', (e) => e.textContent.trim());
  ok((await a.evaluate(() => window.__lastPixel.net.room.mode)) === 'rival', `private Rival room created (${code})`);
  await b.type('#lobby-code', code);
  await b.click('#screen-lobby [data-action="join"]');
  await a.waitForFunction(() => window.__lastPixel.net.room?.players?.length === 2, { timeout: 5000 });
  const titleB = await b.$eval('#lobby-title', (e) => e.textContent);
  ok(titleB === 'RIVAL', `joining by code from the Team Up lobby shows the room's mode (${titleB})`);
  const timeOpts = await a.$$eval('#lobby-settings .lrow:nth-child(1) button', (els) => els.map((e) => e.textContent).join(','));
  ok(timeOpts === '3 MIN,5 MIN,7 MIN', `Rival time options (${timeOpts})`);
  const defaults = await a.evaluate(() => JSON.stringify(window.__lastPixel.net.room.settings));
  ok(defaults === JSON.stringify({ time: 300, pixels: 'normal', enemies: 'few' }), `Rival defaults (${defaults})`);
  await a.$eval('#lobby-settings .lrow:nth-child(1) .seg button:nth-child(1)', (el) => el.click());
  await b.waitForFunction(() => window.__lastPixel.net.room?.settings?.time === 180, { timeout: 3000 });
  ok(true, 'host picks 3 MIN and the guest sees it');
  await a.evaluate(() => window.__lastPixel.net.send({ t: 'settings', settings: { time: 0 } }));
  await wait(300);
  ok((await a.evaluate(() => window.__lastPixel.net.room.settings.time)) === 180, 'server rejects a time limit of OFF in Rival');
  await shot(a, 'rv-lobby.png');

  await a.click('#lobby-start');
  await Promise.all([a, b].map((p) => p.waitForFunction(() => {
    const sc = window.__lastPixel.game.scene.getScene('Rival');
    return sc && sc.sys.isActive() && sc.latest;
  }, { timeout: 10000 })));
  ok(true, 'Rival match starts on both clients');
  await debug(a, { cmd: 'calm' });
  await wait(1200);
  let va = await view(a);
  let vb = await view(b);
  const aId = va.myId;
  const bId = vb.myId;
  ok(va.cores.length === 2 && va.myCore !== vb.myCore, `each player has their own core (${va.myCore} / ${vb.myCore})`);
  const homeA = va.cores[va.myCore];
  const homeB = va.cores[vb.myCore];
  ok(Math.hypot(va.players[aId].x - homeA.x, va.players[aId].y - homeA.y) < 120, 'Alpha starts at their core');
  ok(Math.hypot(vb.players[bId].x - homeB.x, vb.players[bId].y - homeB.y) < 120, 'Bravo starts at their core');
  ok(va.territory[va.mySlot] > 0 && va.territory[vb.mySlot] > 0, `both start owning their plaza (${va.territory})`);
  ok(va.hash === vb.hash, 'starting ownership identical on both screens');
  ok(!va.barHidden && /YOUR GROUND/.test(va.barLabel), `territory bar in the HUD (${va.barLabel})`);
  const timeLeft = await a.$eval('#hud-time', (e) => e.textContent);
  ok(/^2:5\d$/.test(timeLeft), `match uses the 3 minute setting (${timeLeft} left)`);

  console.log('Claims');
  const t0 = va.territory[va.mySlot];
  await debug(a, { cmd: 'fill' });
  await debug(a, { cmd: 'tp', x: homeA.x, y: homeA.y + 20 });
  await wait(2200);
  va = await view(a);
  vb = await view(b);
  ok(va.players[aId].carried === 0, 'deposit at your own core empties your pixels');
  ok(va.territory[va.mySlot] > t0 + 40, `deposits claim ground (${t0} → ${va.territory[va.mySlot]} tiles)`);
  ok(va.hash === vb.hash && va.owned === sum(va.territory), `ownership synced on both screens (${va.owned} owned tiles)`);
  ok(va.restored === va.owned && vb.restored === vb.owned, 'every owned tile is restored on both clients');

  await debug(b, { cmd: 'fill' });
  await debug(b, { cmd: 'tp', x: homeA.x + 20, y: homeA.y });
  await wait(1200);
  vb = await view(b);
  ok(vb.players[bId].carried === 20, "a rival's core does not take your pixels");
  await debug(b, { cmd: 'tp', x: homeB.x, y: homeB.y + 20 });
  await wait(2200);
  vb = await view(b);
  ok(vb.players[bId].carried === 0 && vb.territory[vb.mySlot] > 60, `Bravo claims at their own core (${vb.territory[vb.mySlot]} tiles)`);
  await shot(a, 'rv-claims.png');

  console.log('Pushing borders');
  await debug(b, { cmd: 'claim', n: 700 });
  await wait(400);
  vb = await view(b);
  const bBefore = vb.territory[vb.mySlot];
  await debug(a, { cmd: 'claim', n: 1500 });
  await wait(600);
  va = await view(a);
  vb = await view(b);
  ok(va.territory[vb.mySlot] < bBefore, `Alpha's claims take Bravo's tiles once borders meet (${bBefore} → ${va.territory[vb.mySlot]})`);
  ok(va.hash === vb.hash && va.owned === sum(va.territory), 'contested ownership synced');
  await debug(a, { cmd: 'tp', x: (homeA.x + homeB.x) / 2, y: (homeA.y + homeB.y) / 2 });
  await wait(700);
  await shot(a, 'rv-border.png');

  console.log('Dash-check');
  await debug(a, { cmd: 'peace' });
  const mid = { x: (homeA.x + homeB.x) / 2, y: (homeA.y + homeB.y) / 2 };
  await debug(a, { cmd: 'fill' });
  await debug(a, { cmd: 'tp', x: mid.x, y: mid.y });
  await debug(b, { cmd: 'tp', x: mid.x - 70, y: mid.y });
  await wait(500);
  va = await view(a);
  const bHad = va.players[bId].carried;
  await b.bringToFront();
  await b.keyboard.down('KeyD');
  await wait(60);
  await b.keyboard.press('Space');
  await wait(300);
  await b.keyboard.up('KeyD');
  await wait(500);
  va = await view(a);
  vb = await view(b);
  ok(va.players[aId].down && va.players[aId].carried === 0, 'a dash knocks the rival out (no hearts in Rival)');
  ok(vb.players[bId].carried === Math.min(40, bHad + 20), `the attacker takes all their pixels (${bHad} → ${vb.players[bId].carried})`);
  ok(await a.evaluate(() => document.querySelector('#hud-lives').children.length === 0), 'no hearts in the Rival HUD');
  await shot(b, 'rv-dash-ko.png');
  await wait(4600);
  va = await view(a);
  ok(!va.players[aId].down && Math.hypot(va.players[aId].x - homeA.x, va.players[aId].y - homeA.y) < 120, 'the knocked-out player respawns at their core');

  console.log('Prism');
  await debug(a, { cmd: 'tp', x: homeA.x + 140, y: homeA.y });
  await wait(300);
  await debug(a, { cmd: 'prism' });
  await wait(1000);
  va = await view(a);
  vb = await view(b);
  ok(va.prism && vb.prism, 'the Prism appears on both screens');
  if (va.prism) await debug(a, { cmd: 'tp', x: va.prism.x, y: va.prism.y });
  await wait(1200);
  va = await view(a);
  vb = await view(b);
  ok(va.players[aId].prism === 1 && vb.prism?.carrier === aId, 'Alpha picks up the Prism (both screens agree)');
  const beforePrism = va.territory[va.mySlot];
  await debug(a, { cmd: 'tp', x: homeA.x, y: homeA.y });
  await wait(1200);
  va = await view(a);
  ok(!va.prism && va.territory[va.mySlot] > beforePrism + 50, `the Prism claims a big chunk at your core (${beforePrism} → ${va.territory[va.mySlot]})`);
  await shot(a, 'rv-prism.png');

  console.log('Snake tail');
  await debug(a, { cmd: 'fill' });
  await debug(b, { cmd: 'fill' });
  await debug(a, { cmd: 'tp', x: mid.x - 120, y: mid.y });
  await debug(b, { cmd: 'tp', x: mid.x, y: mid.y + 200 });
  await wait(400);
  await a.bringToFront();
  await a.keyboard.down('KeyD');
  await wait(1100);
  await a.keyboard.up('KeyD');
  await wait(700);
  // Tail pixel 6 as Alpha's own screen draws it (the server uses the same path)
  const seg = await a.evaluate((id) => {
    const sc = window.__lastPixel.game.scene.getScene('Rival');
    const av = sc.avatars.get(id);
    return av.path.at(av.opts.tailFirst + 6 * av.opts.tailGap);
  }, aId);
  va = await view(a);
  const tailBefore = va.players[aId].carried;
  const bLoad = va.players[bId].carried;
  await shot(b, 'rv-tail-from-b.png');
  await debug(b, { cmd: 'tp', x: seg.x, y: seg.y });
  await wait(700);
  va = await view(a);
  vb = await view(b);
  ok(va.players[bId].down && va.players[bId].carried === 0 && va.players[aId].carried === Math.min(40, tailBefore + bLoad), `walking into a rival's tail knocks you out and gives them your pixels (${tailBefore}+${bLoad} → ${va.players[aId].carried})`);
  ok(vb.players[aId].carried === va.players[aId].carried, 'both screens agree on the longer tail');
  ok(va.players[aId].carried > 20, 'Rival carries more than 20');
  await shot(a, 'rv-snake.png');
  await debug(a, { cmd: 'tp', x: homeA.x, y: homeA.y });
  await wait(4600);

  console.log('End of match');
  await debug(a, { cmd: 'time', v: 179 });
  await Promise.all([a, b].map((p) => p.waitForSelector('#screen-teamend:not(.hidden)', { timeout: 15000 })));
  const titleEndA = await a.evaluate(() => document.querySelector('#teamend-sub').textContent);
  const titleEndB = await b.evaluate(() => document.querySelector('#teamend-sub').textContent);
  ok(/You held the most ground/.test(titleEndA), `winner sees victory (${titleEndA})`);
  ok(/ALPHA wins/i.test(titleEndB), `loser sees who won (${titleEndB})`);
  const rows = await b.$eval('#teamend-players', (e) => e.textContent);
  ok(/#1 ALPHA/i.test(rows) && /#2 BRAVO/i.test(rows), 'end screen ranks both players');
  await shot(b, 'rv-end.png');
  await a.click('#screen-teamend [data-action="mplobby"]');
  await a.waitForSelector('#screen-lobby:not(.hidden)', { timeout: 3000 });
  ok((await a.$eval('#lobby-title', (e) => e.textContent)) === 'RIVAL', 'back in the Rival lobby');

  console.log('Quick match keeps modes apart');
  const c = await openClient('Charlie');
  const d = await openClient('Delta', 'teamup');
  const e2 = await openClient('Echo');
  await c.click('#screen-lobby [data-action="quick"]');
  await c.waitForFunction(() => window.__lastPixel.net.room?.public === true, { timeout: 5000 });
  await d.click('#screen-lobby [data-action="quick"]');
  await d.waitForFunction(() => window.__lastPixel.net.room?.public === true, { timeout: 5000 });
  await e2.click('#screen-lobby [data-action="quick"]');
  await e2.waitForFunction(() => window.__lastPixel.net.room?.players?.length === 2, { timeout: 5000 });
  const codes = await Promise.all([c, d, e2].map((p) => p.evaluate(() => window.__lastPixel.net.room.code + ':' + window.__lastPixel.net.room.mode)));
  ok(codes[0] === codes[2] && codes[0] !== codes[1] && /rival$/.test(codes[0]) && /teamup$/.test(codes[1]), `Rival and Team Up quick matches stay separate (${codes.join(' ')})`);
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
