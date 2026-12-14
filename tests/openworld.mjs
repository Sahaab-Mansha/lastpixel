// Open World end-to-end test: starts the real server (test-only debug
// commands, a throwaway data directory) and plays Open World in real browsers:
// mode card, PLAY into one room, live roster, ownership synced, a late joiner's
// full world sync, leaderboards, a player leaving (grey ground), automatic
// reconnection to the same room, the room-full message, a second tab joining
// as a guest, and no console errors.
//
// Usage: npm run build && npm run test:openworld   (SHOTS=/dir saves screenshots)

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', 'dist');
const shots = process.env.SHOTS || null;
const chrome = process.env.CHROME || '/usr/bin/google-chrome';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const WS_PORT = Number(process.env.TEST_WS_PORT || 8797);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-ow-e2e-'));

let failures = 0;
const ok = (cond, label) => {
  console.log(`  ${cond ? 'ok ' : 'FAIL'} ${label}`);
  if (!cond) failures++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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

const srv = spawn(process.execPath, [path.join(here, '..', 'server', 'index.js')], {
  env: { ...process.env, PORT: String(WS_PORT), LP_DEBUG: '1', LP_DATA_DIR: DATA },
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
async function openPage(name, ctx) {
  ctx = ctx || (await browser.createBrowserContext());
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  await page.goto(base);
  await page.waitForFunction(() => window.__lastPixel && document.querySelector('#screen-menu:not(.hidden)'), { timeout: 15000 });
  await page.click('#screen-menu [data-action="modes"]');
  await page.click('#screen-modes [data-action="openworld"]');
  // Fill fields directly: the lobby panel shifts when the leaderboard loads,
  // and a tab brought to the front can swallow the first keystroke
  await page.$eval('#lobby-name', (e, v) => (e.value = v), name);
  page.ctx = ctx;
  return page;
}
const shot = async (page, file) => shots && page.screenshot({ path: path.join(shots, file) });
const inWorld = (page) =>
  page.waitForFunction(() => {
    const sc = window.__lastPixel.game.scene.getScene('OpenWorld');
    return sc && sc.sys.isActive() && sc.latest;
  }, { timeout: 10000 });

// What a client sees in Open World
const view = (page) =>
  page.evaluate(() => {
    const { game, net } = window.__lastPixel;
    const sc = game.scene.getScene('OpenWorld');
    if (!sc || !sc.sys.isActive() || !sc.latest) return { active: false };
    let hash = 0;
    let owned = 0;
    for (let i = 0; i < sc.owner.length; i++) {
      if (sc.owner[i]) owned++;
      hash = (hash * 31 + sc.owner[i] * (i + 1)) % 1000000007;
    }
    return {
      active: true,
      myId: net.id,
      myOid: sc.myOid,
      room: sc.roomInfo,
      avatars: sc.avatars.size,
      ownerSlots: [...sc.ownerSlot.entries()],
      counts: Object.fromEntries(sc.ownerCount),
      owned,
      hash,
      restored: sc.recon.restoredCount,
      board: sc.board,
      barLabel: document.querySelector('#hud-bar-label').textContent,
      team: document.querySelector('#team-panel').textContent,
      timerHidden: document.querySelector('#hud-time')?.closest('.hidden') !== null,
    };
  });
const debug = (page, msg) => page.evaluate((m) => window.__lastPixel.net.send({ t: 'debug', ...m }), msg);
const press = (page, sel) => page.$eval(sel, (e) => e.click());
const status = (page) => page.$eval('#lobby-status', (e) => e.textContent);

const wsClients = [];
try {
  console.log('Joining');
  const a = await openPage('Alpha');
  const title = await a.$eval('#lobby-title', (e) => e.textContent);
  const playLabel = await a.$eval('#lobby-quick', (e) => e.textContent);
  const joinLabel = await a.$eval('#lobby-join-btn', (e) => e.textContent);
  ok(title === 'OPEN WORLD' && playLabel === 'PLAY' && joinLabel === 'JOIN FRIEND', `Open World lobby (${title} · ${playLabel} · ${joinLabel})`);
  await a.waitForFunction(() => !document.querySelector('#lobby-board').classList.contains('hidden'), { timeout: 5000 });
  ok(/GLOBAL LEADERBOARD/.test(await a.$eval('#lobby-board', (e) => e.textContent)), 'global leaderboard shown in the lobby');
  await shot(a, 'ow-lobby.png');
  await press(a, '#lobby-quick');
  await inWorld(a);
  let va = await view(a);
  ok(va.active && va.avatars === 1 && /^ROOM [A-Z2-9]{4} · 1\/10/.test(va.barLabel), `PLAY drops you straight into a room (${va.barLabel})`);
  const code = va.room.code;

  const b = await openPage('Bravo');
  await press(b, '#lobby-quick');
  await inWorld(b);
  await wait(800);
  va = await view(a);
  let vb = await view(b);
  ok(vb.room.id === va.room.id, 'the second player is matched into the same room');
  ok(va.avatars === 2 && vb.avatars === 2, `both see each other (${va.avatars} / ${vb.avatars})`);
  ok(/· 2\/10/.test(va.barLabel), `head count updates live (${va.barLabel})`);
  await shot(a, 'ow-two.png');

  console.log('Ground');
  await debug(a, { cmd: 'peace' });
  await debug(a, { cmd: 'claim', n: 150 });
  await debug(b, { cmd: 'claim', n: 90 });
  await wait(2600);
  va = await view(a);
  vb = await view(b);
  ok(va.owned > 200 && va.hash === vb.hash, `ownership identical on both screens (${va.owned} owned)`);
  ok(va.board.length >= 2 && va.board[0].name === 'ALPHA', `room leaderboard ranks players (${va.board.map((e) => `${e.name}:${e.tiles}`).join(' ')})`);
  ok(/ALPHA|YOU/.test(va.team) && /BRAVO/.test(va.team), 'leaderboard in the HUD player panel');

  console.log('Late joiner');
  const c = await openPage('Charlie');
  await c.$eval('#lobby-code', (e, v) => (e.value = v), code);
  await press(c, '#lobby-join-btn');
  await inWorld(c);
  await wait(800);
  va = await view(a);
  const vc = await view(c);
  ok(vc.room.id === va.room.id, 'JOIN FRIEND with the room code');
  ok(vc.hash === va.hash && vc.owned === va.owned, `the late joiner gets the whole world (owned ${vc.owned} = ${va.owned})`);
  ok(Math.abs(vc.restored - va.restored) <= 2, `restored tiles match (${vc.restored} vs ${va.restored})`);
  ok(vc.avatars === 3, 'and sees everyone already there');

  console.log('Menu');
  await a.bringToFront();
  await press(a, '#btn-pause');
  await a.waitForFunction(() => !document.querySelector('#mp-board').classList.contains('hidden') && /THIS ROOM/.test(document.querySelector('#mp-board').textContent), { timeout: 5000 });
  const roomLine = await a.$eval('#mp-room', (e) => e.textContent);
  ok(roomLine.includes(code) && /3\/10/.test(roomLine), `in-game menu shows the room code and count (${roomLine})`);
  ok(/GLOBAL LEADERBOARD/.test(await a.$eval('#mp-board', (e) => e.textContent)), 'in-game menu shows the room and global leaderboards');
  await shot(a, 'ow-menu.png');
  await press(a, '#screen-mpmenu [data-action="mpresume"]');

  console.log('Leaving');
  const bravoOid = vb.myOid;
  await b.bringToFront();
  await press(b, '#btn-pause');
  await press(b, '#screen-mpmenu [data-action="mpquit"]');
  await wait(2500); // the room leaderboard is sent every 2 s
  await a.bringToFront(); // background tabs don't redraw the HUD
  const away = await a
    .waitForFunction(() => /BRAVO[^A-Z]*AWAY/.test(document.querySelector('#team-panel').textContent), { timeout: 4000 })
    .then(() => true, () => false);
  va = await view(a);
  ok(va.avatars === 2, 'a player who leaves disappears for the others');
  ok(!va.ownerSlots.some(([oid]) => oid === bravoOid) && (va.counts[bravoOid] || 0) > 50, `their ground stays, drawn grey (${va.counts[bravoOid]} tiles)`);
  ok(away, `the room leaderboard keeps them as AWAY (${va.team})`);

  console.log('Reconnecting');
  const roomBefore = va.room.id;
  const oidBefore = va.myOid;
  await a.evaluate(() => window.__lastPixel.net.ws.close());
  await a.waitForFunction(() => !document.querySelector('#screen-reconnect').classList.contains('hidden'), { timeout: 3000 });
  ok(true, 'losing the connection shows the reconnecting screen');
  await shot(a, 'ow-reconnect.png');
  await inWorld(a);
  await wait(500);
  va = await view(a);
  ok(va.room.id === roomBefore && va.myOid === oidBefore, 'reconnects into the same room as the same owner');
  ok((va.counts[oidBefore] || 0) > 150, `with their ground (${va.counts[oidBefore]} tiles)`);

  console.log('Room full');
  // Fill Alpha's room to 10 with plain WebSocket players
  for (let i = 0; i < 8; i++) {
    const ws = new WebSocket(`ws://127.0.0.1:${WS_PORT}`);
    wsClients.push(ws);
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ t: 'hello', name: `BOT${i}`, token: `filltoken${i}xxxxxxxxxxxxx` }));
    ws.send(JSON.stringify({ t: 'join', code }));
  }
  await wait(800);
  await b.bringToFront();
  await b.waitForFunction(() => !document.querySelector('#screen-lobby').classList.contains('hidden'), { timeout: 3000 });
  await b.$eval('#lobby-code', (e, v) => (e.value = v), code);
  await press(b, '#lobby-join-btn');
  await b.waitForFunction(() => /full/i.test(document.querySelector('#lobby-status').textContent), { timeout: 5000 });
  ok(/Room is full \(10\/10\)/.test(await status(b)), `room-full message (${await status(b)})`);
  await shot(b, 'ow-full.png');
  // A deliberate leave frees the seat at once (a dropped connection would hold it)
  wsClients.forEach((w) => (w.send(JSON.stringify({ t: 'leave' })), w.close()));
  await wait(500);

  console.log('Second tab');
  // Same browser profile as Charlie, so the same player token
  const c2 = await openPage('Charlie', c.ctx);
  await c2.$eval('#lobby-code', (e, v) => (e.value = v), code);
  await press(c2, '#lobby-join-btn');
  await inWorld(c2);
  await wait(500);
  const vc2 = await view(c2);
  const vc1 = await view(c);
  ok(vc2.room.id === vc1.room.id && vc2.myOid !== vc1.myOid, 'a second tab of the same player joins as a separate guest');

  ok(errors.length === 0, `no console errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
} catch (err) {
  console.log(`  FAIL ${err.stack.split('\n').slice(0, 2).join(' ')} @ ${err.stack.split('\n').find((l) => l.includes('openworld.mjs:'))}`);
  console.log('  page errors:', errors.slice(0, 5));
  failures++;
} finally {
  wsClients.forEach((w) => w.close());
  await browser.close();
  const exited = new Promise((r) => srv.once('exit', r));
  srv.kill();
  await exited;
  web.close();
  fs.rmSync(DATA, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
