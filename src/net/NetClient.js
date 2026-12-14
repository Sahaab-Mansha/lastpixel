// WebSocket client for the multiplayer server. Emits every server message by
// its type ('welcome', 'room', 'start', 's' (snapshot), 'end', 'error', ...).

import Phaser from 'phaser';
import { store } from '../core/Storage.js';

const randomToken = () => {
  const b = new Uint8Array(18);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// Private player token: identifies this browser's Open World progress. The
// server stores only a hash of it. A second tab of the same browser that
// collides with the first gets its own tab-only guest token.
function playerToken() {
  try {
    const guest = sessionStorage.getItem('lp-guest-token');
    if (guest) return guest;
  } catch {
    // storage unavailable: fall through
  }
  let t = store.settings.playerToken;
  if (!t) {
    t = randomToken();
    store.setSetting('playerToken', t);
  }
  return t;
}

// Server address: ?server=ws://host:port in the page URL, then VITE_SERVER_URL at
// build time, otherwise the page's host on :8787.
export function serverUrl() {
  const fromQuery = new URLSearchParams(location.search).get('server');
  if (fromQuery && /^wss?:\/\//.test(fromQuery)) return fromQuery;
  const fromEnv = import.meta.env && import.meta.env.VITE_SERVER_URL;
  if (fromEnv) return fromEnv;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.hostname || 'localhost'}:8787`;
}

export class NetClient extends Phaser.Events.EventEmitter {
  constructor() {
    super();
    this.ws = null;
    this.id = null;
    this.room = null;
    this.rtt = 0;
    this.status = 'offline'; // offline | connecting | online
    this.token = playerToken();
    this.name = 'PLAYER';
    this.lastWorld = null; // Open World room id, for reconnecting
  }

  hello() {
    this.send({ t: 'hello', name: this.name, token: this.token });
  }

  // This tab is a second copy of a player already in the room: play as a guest
  useGuestToken() {
    this.token = randomToken();
    try {
      sessionStorage.setItem('lp-guest-token', this.token);
    } catch {
      // ignore
    }
    this.hello();
  }

  // Resolves once the server has welcomed us. A call while a connection is
  // still opening waits for that one (and its hello carries the latest name).
  connect(name) {
    if (name) this.name = name;
    if (this.status === 'online') {
      this.hello();
      return Promise.resolve();
    }
    if (this.status === 'connecting' && this.pending) return this.pending.then(() => this.hello()); // runs before the caller's next send
    this.status = 'connecting';
    this.emit('status', this.status);
    this.pending = new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(serverUrl());
      this.ws = ws;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.close();
          reject(new Error('Server did not respond'));
        }
      }, 5000);
      ws.onopen = () => this.hello();
      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.t === 'welcome') {
          this.id = msg.id;
          this.status = 'online';
          this.emit('status', this.status);
          this.pingTimer = setInterval(() => this.send({ t: 'ping', c: performance.now() }), 2000);
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            resolve();
          }
        } else if (msg.t === 'pong') {
          this.rtt = performance.now() - msg.c;
        } else if (msg.t === 'room') {
          this.room = msg;
        } else if (msg.t === 'left') {
          this.room = null;
          this.lastWorld = null;
        } else if (msg.t === 'start' && msg.mode === 'openworld') {
          this.lastWorld = msg.room.id;
        }
        this.emit(msg.t, msg);
      };
      ws.onclose = () => {
        clearInterval(this.pingTimer);
        clearTimeout(timeout);
        this.status = 'offline';
        this.room = null;
        this.ws = null;
        this.emit('status', this.status);
        this.emit('disconnect');
        if (!settled) {
          settled = true;
          reject(new Error('Could not reach the multiplayer server'));
        }
      };
    });
    this.pending.catch(() => {}).finally(() => (this.pending = null));
    return this.pending;
  }

  send(msg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  get isHost() {
    return !!this.room && this.room.host === this.id;
  }

  leave() {
    this.send({ t: 'leave' });
    this.room = null;
    this.lastWorld = null;
  }
}

export const net = new NetClient();
