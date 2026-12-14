// Open World server test: real WebSocket clients against the real server
// (with test-only debug commands), using a throwaway data directory.
// Covers automatic matchmaking, strict 10-player capacity under simultaneous
// joins, private rooms, cross-room isolation, reconnection with a held seat,
// the global leaderboard, and persistence across a server restart.
//
// Usage: node tests/openworld-server.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.TEST_WS_PORT || 8799);
const URL = `ws://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-ow-'));

let failures = 0;
const ok = (cond, label) => {
  console.log(`  ${cond ? 'ok ' : 'FAIL'} ${label}`);
  if (!cond) failures++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let srv = null;
async function startServer() {
  srv = spawn(process.execPath, [path.join(here, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), LP_DEBUG: '1', LP_DATA_DIR: DATA },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    srv.stdout.on('data', (d) => /server on/i.test(String(d)) && resolve());
    srv.on('exit', (c) => reject(new Error(`server exited ${c}`)));
    setTimeout(resolve, 2000);
  });
}
async function stopServer() {
  const done = new Promise((r) => srv.once('exit', r));
  srv.kill('SIGTERM');
  await done;
}

let tokenN = 0;
const newToken = () => `testtoken${String(++tokenN).padStart(8, '0')}${Math.random().toString(36).slice(2, 10)}`;

// A test client: keeps every message, can wait for one matching a predicate
function client(name, token = newToken()) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const c = { name, token, ws, msgs: [], waiters: [], room: null, start: null, id: 0 };
    c.send = (m) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
    c.waitFor = (pred, ms = 4000) =>
      new Promise((res, rej) => {
        const hit = c.msgs.find(pred);
        if (hit) return res(hit);
        const w = { pred, res };
        c.waiters.push(w);
        setTimeout(() => {
          c.waiters = c.waiters.filter((x) => x !== w);
          rej(new Error(`${name}: timed out waiting`));
        }, ms);
      });
    c.close = () => new Promise((r) => (ws.readyState === WebSocket.CLOSED ? r() : (ws.once('close', r), ws.close())));
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.t === 's') return; // snapshots: not needed here
      if (m.t === 'welcome') c.id = m.id;
      if (m.t === 'room') c.room = m;
      if (m.t === 'start') c.start = m;
      c.msgs.push(m);
      for (const w of [...c.waiters]) if (w.pred(m)) (c.waiters = c.waiters.filter((x) => x !== w)), w.res(m);
    });
    ws.on('open', () => c.send({ t: 'hello', name, token }));
    ws.on('error', reject);
    c.waitFor((m) => m.t === 'welcome').then(() => resolve(c), reject);
  });
}

// Wait for the join outcome: { room } or { error }
async function joined(c) {
  const m = await c.waitFor((m) => m.t === 'start' || m.t === 'error', 6000);
  return m.t === 'start' ? { room: m.room } : { error: m.msg, code: m.code };
}

const ownedBy = (start, oid) => {
  const owner = Buffer.from(start.owner, 'base64');
  let n = 0;
  for (const o of owner) if (o === oid) n++;
  return n;
};
const myOid = (c) => c.start.players.find((p) => p.id === c.id)?.oid;

const all = [];
try {
  await startServer();

  console.log('Matchmaking');
  // 37 players press PLAY at the same moment
  const crowd = await Promise.all(Array.from({ length: 37 }, (_, i) => client(`Q${i}`)));
  all.push(...crowd);
  crowd.forEach((c) => c.send({ t: 'quick', mode: 'openworld' }));
  const results = await Promise.all(crowd.map(joined));
  ok(results.every((r) => r.room), `all 37 quick joins got a room (${results.filter((r) => r.error).map((r) => r.error).join(',') || 'no errors'})`);
  const sizes = new Map();
  for (const r of results) if (r.room) sizes.set(r.room.id, (sizes.get(r.room.id) || 0) + 1);
  const sorted = [...sizes.values()].sort((a, b) => b - a);
  ok(JSON.stringify(sorted) === '[10,10,10,7]', `37 players fill rooms 10/10/10/7 (${sorted})`);
  const health = await (await fetch(`http://127.0.0.1:${PORT}/health`)).json();
  ok(health.openWorld.rooms === 4 && health.openWorld.players === 37, `health reports 4 rooms / 37 players (${JSON.stringify(health.openWorld)})`);
  const lastRoom = [...sizes.entries()].find(([, n]) => n === 7)[0];
  const extra = await client('Q37');
  all.push(extra);
  extra.send({ t: 'quick', mode: 'openworld' });
  const ex = await joined(extra);
  ok(ex.room && ex.room.id === lastRoom, 'the next quick join fills the 7-player room, not a new one');

  console.log('Capacity under simultaneous joins');
  const host = await client('HOST');
  all.push(host);
  host.send({ t: 'create', mode: 'openworld' });
  const hostRoom = (await joined(host)).room;
  ok(hostRoom && !hostRoom.public && /^[A-Z2-9]{4}$/.test(hostRoom.code), `private room created with code ${hostRoom?.code}`);
  const rush = await Promise.all(Array.from({ length: 25 }, (_, i) => client(`R${i}`)));
  all.push(...rush);
  rush.forEach((c) => c.send({ t: 'join', code: hostRoom.code }));
  const rushRes = await Promise.all(rush.map(joined));
  const inRoom = rushRes.filter((r) => r.room).length;
  const full = rushRes.filter((r) => r.code === 'full').length;
  ok(inRoom === 9 && full === 16, `25 simultaneous joins: 9 get in (10 with the host), 16 told the room is full (${inRoom} in, ${full} full)`);
  const after = (await (await fetch(`http://127.0.0.1:${PORT}/health`)).json()).openWorld.players;
  ok(after === 38 + 10, `server counts exactly 48 players inside (${after})`);
  const fullMsg = rushRes.find((r) => r.code === 'full');
  ok(fullMsg && /10\/10/.test(fullMsg.error), `room-full message says 10/10 (${fullMsg?.error})`);

  console.log('Private rooms');
  const nobody = await client('NOPE');
  all.push(nobody);
  nobody.send({ t: 'join', code: 'ZZZZ' });
  ok((await joined(nobody)).error === 'Room not found', 'unknown code is refused');
  const pa = await client('PA');
  const pb = await client('PB');
  all.push(pa, pb);
  pa.send({ t: 'create', mode: 'openworld' });
  const privA = (await joined(pa)).room;
  pb.send({ t: 'join', code: privA.code.toLowerCase() });
  const privB = (await joined(pb)).room;
  ok(privB && privB.id === privA.id, 'a friend joins the private room by code');
  ok(!crowd.some((c) => c.start?.room.id === privA.id), 'quick match never puts strangers in a private room');
  ok(pb.start.players.length === 2 && pb.start.players.some((p) => p.name === 'PA'), 'the joiner gets the full roster in the start message');
  await pa.waitFor((m) => m.t === 'roster' && m.players.length === 2);
  ok(true, 'players already inside get the new roster');

  console.log('Isolation');
  pa.send({ t: 'debug', cmd: 'claim', n: 120 });
  await wait(2500);
  const lbA = pa.msgs.filter((m) => m.t === 'lb' && m.room).pop();
  const lbOther = crowd[0].msgs.filter((m) => m.t === 'lb' && m.room).pop();
  const paTiles = lbA?.room.find((e) => e.name === 'PA')?.tiles || 0;
  ok(paTiles > 50, `claims change ground in PA's room (${paTiles} tiles)`);
  ok(lbOther && !lbOther.room.some((e) => e.name === 'PA'), "PA never appears in another room's leaderboard");
  const before = pa.start.room.id;
  pa.send({ t: 'join', code: hostRoom.code });
  pa.send({ t: 'quick', mode: 'openworld' });
  pa.send({ t: 'rejoin', room: crowd[0].start.room.id });
  await wait(400);
  ok(!pa.msgs.some((m) => m.t === 'start' && m.room.id !== before), 'a player inside a room cannot join or rejoin another one');

  console.log('Reconnection');
  const rc = await client('RC');
  all.push(rc);
  rc.send({ t: 'join', code: privA.code });
  const rcRoom = (await joined(rc)).room;
  rc.send({ t: 'debug', cmd: 'claim', n: 80 });
  await wait(300);
  const rcOid = myOid(rc);
  await rc.close(); // connection lost: the seat is held
  // Fill the room up to the held seat: PA + PB inside + RC held -> 7 more fit, the 8th doesn't
  const fill = await Promise.all(Array.from({ length: 8 }, (_, i) => client(`F${i}`)));
  all.push(...fill);
  fill.forEach((c) => c.send({ t: 'join', code: privA.code }));
  const fillRes = await Promise.all(fill.map(joined));
  ok(fillRes.filter((r) => r.room).length === 7 && fillRes.filter((r) => r.code === 'full').length === 1, `a held seat counts toward 10 (${fillRes.filter((r) => r.room).length} joined)`);
  const rc2 = await client('RC', rc.token);
  all.push(rc2);
  rc2.send({ t: 'rejoin', room: rcRoom.id });
  const back = await joined(rc2);
  ok(back.room && back.room.id === rcRoom.id, 'the reconnecting player gets back into their full room');
  ok(myOid(rc2) === rcOid && ownedBy(rc2.start, rcOid) > 60, `same owner id and ground after reconnecting (${ownedBy(rc2.start, rcOid)} tiles)`);
  const dup = await client('RC', rc.token);
  all.push(dup);
  dup.send({ t: 'rejoin', room: rcRoom.id });
  const dupRes = await joined(dup);
  ok(dupRes.code === 'dup', `the same player in a second tab is refused (${dupRes.error})`);

  console.log('Same player in two places');
  const twinA = await client('TWIN');
  all.push(twinA);
  twinA.send({ t: 'quick', mode: 'openworld' });
  const twinRoom = (await joined(twinA)).room;
  const twinB = await client('TWIN', twinA.token); // same browser, second tab
  all.push(twinB);
  twinB.send({ t: 'quick', mode: 'openworld' });
  const twinRes = await joined(twinB);
  ok(twinRes.code === 'dup', `PLAY from a second tab is told it is already playing (${twinRes.error})`);
  const twinGuest = await client('TWIN', newToken()); // what the browser does next: retry as a guest
  all.push(twinGuest);
  twinGuest.send({ t: 'quick', mode: 'openworld' });
  const guestRoom = (await joined(twinGuest)).room;
  ok(guestRoom && guestRoom.id === twinRoom.id, 'the guest tab lands in the same room as the first tab');

  console.log('Returning player');
  // TWIN owns ground in their room, then everyone there except a few leaves
  twinA.send({ t: 'debug', cmd: 'claim', n: 60 });
  await wait(200);
  for (const c of [twinA, twinGuest]) c.send({ t: 'leave' });
  // Another public room now has more players and a free seat
  const fuller = [...sizes.keys()].find((id) => id !== twinRoom.id);
  crowd.find((c) => c.start?.room.id === fuller).send({ t: 'leave' });
  await wait(300);
  const twinBack = await client('TWIN', twinA.token);
  all.push(twinBack);
  twinBack.send({ t: 'quick', mode: 'openworld' });
  const backRoom = (await joined(twinBack)).room;
  ok(backRoom && backRoom.id === twinRoom.id, 'PLAY takes a returning player back to the room where they own ground');
  ok(myOid(twinBack) && ownedBy(twinBack.start, myOid(twinBack)) > 40, 'with their ground');

  console.log('Global leaderboard');
  await wait(2100); // the global board is cached for 2 s
  pa.send({ t: 'lbq' });
  const g = await pa.waitFor((m) => m.t === 'lb' && m.global && !m.room);
  ok(g.global.length > 0 && g.global[0].tiles >= g.global[g.global.length - 1].tiles, `global board is sorted (${g.global.length} entries)`);
  ok(g.me && g.me.name === 'PA', `the asking player's own rank is included (#${g.me?.rank})`);
  ok(!g.global.some((e) => e.room === privA.code || e.room === hostRoom.code), 'private room codes never appear on the global board');
  ok(!JSON.stringify(g).includes(pa.token) && !g.global.some((e) => 'key' in e), 'no tokens or keys are sent to clients');

  console.log('Persistence');
  // PA's ground without their plaza (plazas go neutral when a player leaves)
  const paLb = pa.msgs.filter((m) => m.t === 'lb' && m.room).pop();
  const plaza = ownedBy(pa.start, myOid(pa));
  const paGround = paLb.room.find((e) => e.name === 'PA').tiles - plaza;
  // Everyone leaves the private room on purpose: it is empty but must survive
  for (const c of [pa, pb, rc2, ...fill]) c.send({ t: 'leave' });
  await wait(300);
  await Promise.all(all.map((c) => c.close()));
  all.length = 0;
  await stopServer();
  const files = fs.readdirSync(path.join(DATA, 'rooms')).filter((f) => f.endsWith('.json'));
  ok(files.length === 6, `every room was saved on shutdown (${files.length} files)`);
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'rooms', `${privA.id}.json`), 'utf8'));
  ok(!JSON.stringify(saved).includes(pa.token), 'saved files hold a hash of the player token, not the token');

  await startServer();
  const health2 = await (await fetch(`http://127.0.0.1:${PORT}/health`)).json();
  ok(health2.openWorld.rooms === 6 && health2.openWorld.players === 0, `rooms restored after a restart (${health2.openWorld.rooms})`);
  const pa2 = await client('PA', pa.token);
  all.push(pa2);
  pa2.send({ t: 'join', code: privA.code });
  const pa2Room = (await joined(pa2)).room;
  ok(pa2Room && pa2Room.id === privA.id, 'the private room code still works after the restart');
  const ground2 = ownedBy(pa2.start, myOid(pa2));
  ok(myOid(pa2) === myOid(pa) && ground2 >= paGround - 2, `player progress restored: same owner, ground ${paGround} → ${ground2}`);
  const lb2 = await pa2.waitFor((m) => m.t === 'lb' && m.room);
  ok(lb2.room.some((e) => e.name === 'RC' && !e.online && e.tiles > 0), 'offline players keep their ground on the room leaderboard');
} catch (err) {
  console.log(`  FAIL ${err.stack}`);
  failures++;
} finally {
  await Promise.all(all.map((c) => c.close().catch(() => {})));
  if (srv && srv.exitCode === null) srv.kill('SIGKILL');
  fs.rmSync(DATA, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
