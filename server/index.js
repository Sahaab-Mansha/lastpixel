// THE LAST PIXEL multiplayer server: authoritative simulation over WebSockets.
// Run: npm run server   (PORT=8787 by default)

import http from 'node:http';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Matchmaker } from './Matchmaker.js';
import { Persistence } from './Persistence.js';
import { MODES } from '../src/net/sim/shared.js';

const PORT = Number(process.env.PORT || 8787);
const DEBUG = process.env.LP_DEBUG === '1'; // test-only commands, never enable in production
const MAX_MSGS_PER_SEC = 90;
// Open World saves (LP_DATA_DIR to move them)
const DATA_DIR = process.env.LP_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const mm = new Matchmaker(new Persistence(DATA_DIR));
let nextId = 1;

// A player's key is a hash of the private token their browser keeps, so saved
// files and leaderboards never contain the token itself.
const keyOf = (token) => createHash('sha256').update(String(token)).digest('hex').slice(0, 32);
const cleanToken = (t) => (typeof t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(t) ? t : null);

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: true, ...mm.stats }));
    return;
  }
  if (req.url === '/leaderboard') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(mm.boardFor(null)));
    return;
  }
  res.writeHead(404);
  res.end();
});

// LP_ORIGINS: comma-separated sites allowed to connect (e.g. https://mygame.com).
// Unset = any site may connect.
const ORIGINS = (process.env.LP_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const wss = new WebSocketServer({
  server,
  maxPayload: 4096,
  verifyClient: ({ origin }) => !ORIGINS.length || ORIGINS.includes(origin),
});

// Drop connections that stopped answering (a closed laptop, a dead mobile
// network) so their seats are released instead of lingering.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.alive === false) {
      ws.terminate();
      continue;
    }
    ws.alive = false;
    ws.ping();
  }
}, 20000);
wss.on('close', () => clearInterval(heartbeat));

const cleanMode = (m) => (MODES.includes(m) ? m : 'teamup');
const cleanName = (n) => String(n || '').replace(/[^\w \-]/g, '').trim().slice(0, 12) || 'PLAYER';

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  ws.on('error', () => ws.terminate()); // a broken socket closes; the 'close' handler cleans up
  const client = {
    id: nextId++,
    name: 'PLAYER',
    key: keyOf(randomBytes(16).toString('hex')), // replaced by the browser's token in 'hello'
    room: null,
    slot: -1,
    msgCount: 0,
    send: (data) => ws.readyState === ws.OPEN && ws.send(data),
  };
  const reply = (msg) => client.send(JSON.stringify(msg));
  const rate = setInterval(() => (client.msgCount = 0), 1000);
  reply({ t: 'welcome', id: client.id });

  ws.on('message', (raw) => {
    if (++client.msgCount > MAX_MSGS_PER_SEC) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'i':
        client.room?.input(client, msg);
        break;
      case 'hello': {
        client.name = cleanName(msg.name);
        const token = cleanToken(msg.token);
        if (token && !client.room) client.key = keyOf(token);
        break;
      }
      case 'quick': {
        if (client.room) break;
        const err = mm.quick(client, cleanMode(msg.mode));
        if (err) reply({ t: 'error', msg: err, code: /full/i.test(err) ? 'full' : /another tab/.test(err) ? 'dup' : undefined });
        break;
      }
      case 'create': {
        if (client.room) break;
        const err = mm.createPrivate(client, cleanMode(msg.mode));
        if (err) reply({ t: 'error', msg: err });
        break;
      }
      case 'rejoin': {
        if (client.room) break;
        const err = mm.rejoin(client, msg.room);
        if (err) reply({ t: 'error', msg: err, code: /full/i.test(err) ? 'full' : /another tab/.test(err) ? 'dup' : 'rejoin' });
        break;
      }
      case 'lbq':
        reply({ t: 'lb', ...mm.boardFor(client) });
        break;
      case 'join': {
        if (client.room) break;
        const err = mm.join(client, msg.code);
        if (err) reply({ t: 'error', msg: err, code: /full/i.test(err) ? 'full' : /another tab/.test(err) ? 'dup' : undefined });
        break;
      }
      case 'start': {
        const err = client.room ? client.room.start(client.id) : 'Not in a room';
        if (err) reply({ t: 'error', msg: err });
        break;
      }
      case 'settings': {
        const err = client.room ? client.room.setSettings(client.id, msg.settings && typeof msg.settings === 'object' ? msg.settings : {}) : 'Not in a room';
        if (err) reply({ t: 'error', msg: err });
        break;
      }
      case 'leave':
        client.room?.remove(client, false);
        reply({ t: 'left' });
        break;
      case 'debug':
        if (DEBUG) client.room?.debug(client, msg);
        break;
      case 'ping':
        reply({ t: 'pong', c: msg.c });
        break;
      default:
        break;
    }
  });

  ws.on('close', () => {
    clearInterval(rate);
    client.room?.remove(client, true); // Open World holds the seat for a reconnect
  });
});

server.listen(PORT, () => console.log(`[last-pixel] multiplayer server on :${PORT}`));

// Save every Open World room before exiting
let closing = false;
const shutdown = (sig) => {
  if (closing) return;
  closing = true;
  mm.saveAll();
  console.log(`[last-pixel] ${sig}: Open World rooms saved`);
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
