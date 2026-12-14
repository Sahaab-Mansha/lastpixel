// A room: lobby (2-4 players) -> a Team Up (co-op) or Rival (competitive)
// match on the authoritative simulation. The mode is fixed when the room is made.

import { PLAYER } from '../src/config.js';
import { TeamUpSim } from '../src/net/sim/TeamUpSim.js';
import { RivalSim } from '../src/net/sim/RivalSim.js';
import { TICK_RATE, SNAPSHOT_EVERY, MAX_PLAYERS, TEAM_NAMES, MODES, sanitizeSettings } from '../src/net/sim/shared.js';

export const MIN_PLAYERS = 2;

// One bad tick (a bug in the simulation) must not take the whole server down:
// log it, at most once per 10 s per room, and keep the room running.
export function guardTick(room) {
  try {
    room.tick();
  } catch (err) {
    const now = Date.now();
    if (!room.lastError || now - room.lastError > 10000) {
      room.lastError = now;
      console.error(`[last-pixel] room ${room.code} tick failed:`, err);
    }
  }
}

export class Room {
  constructor(code, isPublic, onEmpty, mode = 'teamup') {
    this.code = code;
    this.isPublic = isPublic;
    this.mode = MODES.includes(mode) ? mode : 'teamup';
    this.onEmpty = onEmpty;
    this.clients = new Map(); // id -> client
    this.hostId = null;
    this.state = 'lobby'; // lobby | playing
    this.sim = null;
    this.timer = null;
    this.settings = sanitizeSettings({}, undefined, this.mode);
  }

  // Host changes match settings while in the lobby
  setSettings(byId, settings) {
    if (this.state !== 'lobby') return 'Match already running';
    if (byId !== this.hostId) return 'Only the host can change settings';
    this.settings = sanitizeSettings(settings, this.settings, this.mode);
    this.broadcastLobby();
    return null;
  }

  get open() {
    return this.state === 'lobby' && this.clients.size < MAX_PLAYERS;
  }

  freeSlot() {
    const used = new Set([...this.clients.values()].map((c) => c.slot));
    for (let s = 0; s < MAX_PLAYERS; s++) if (!used.has(s)) return s;
    return -1;
  }

  add(client) {
    client.slot = this.freeSlot();
    client.room = this;
    this.clients.set(client.id, client);
    if (!this.hostId) this.hostId = client.id;
    this.broadcastLobby();
  }

  remove(client) {
    if (!this.clients.has(client.id)) return;
    this.clients.delete(client.id);
    client.room = null;
    if (this.sim) this.sim.removePlayer(client.id);
    if (this.hostId === client.id) this.hostId = this.clients.size ? [...this.clients.keys()][0] : null;
    if (!this.clients.size) {
      this.stop();
      this.onEmpty(this);
      return;
    }
    this.broadcastLobby();
  }

  lobbyState() {
    return {
      t: 'room',
      code: this.code,
      mode: this.mode,
      public: this.isPublic,
      host: this.hostId,
      state: this.state,
      min: MIN_PLAYERS,
      settings: this.settings,
      players: [...this.clients.values()].map((c) => ({ id: c.id, name: c.name, slot: c.slot, color: TEAM_NAMES[c.slot] })),
    };
  }

  broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const c of this.clients.values()) c.send(data);
  }

  broadcastLobby() {
    this.broadcast(this.lobbyState());
  }

  start(byId) {
    if (this.state !== 'lobby') return 'Match already running';
    if (byId !== this.hostId) return 'Only the host can start';
    if (this.clients.size < MIN_PLAYERS) return `Need at least ${MIN_PLAYERS} players`;
    const seed = (Math.random() * 1e9) | 0;
    const players = [...this.clients.values()].map((c) => ({ id: c.id, name: c.name, slot: c.slot }));
    const Sim = this.mode === 'rival' ? RivalSim : TeamUpSim;
    this.sim = new Sim({ seed, players, settings: this.settings });
    this.state = 'playing';
    this.broadcast({
      t: 'start',
      mode: this.mode,
      seed,
      players: this.sim.startPlayers ? this.sim.startPlayers() : players,
      stations: this.sim.stationTiles,
      needed: this.sim.needed,
      matchTime: this.sim.matchTime,
      settings: this.sim.settings,
    });
    this.broadcastLobby();
    this.timer = setInterval(() => guardTick(this), 1000 / TICK_RATE);
    return null;
  }

  tick() {
    const sim = this.sim;
    sim.step();
    if (sim.tick % SNAPSHOT_EVERY === 0 || sim.over) {
      this.broadcast(sim.snapshot());
    }
    if (sim.over) {
      this.broadcast({ t: 'end', summary: sim.summary() });
      this.stop();
      this.state = 'lobby';
      this.broadcastLobby();
    }
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.sim = null;
  }

  // Test hooks (server must run with LP_DEBUG=1)
  debug(client, msg) {
    const sim = this.sim;
    if (!sim) return;
    const p = sim.players.get(client.id);
    switch (msg.cmd) {
      case 'fill':
        if (p) { while (p.colors.length < PLAYER.capacity) p.colors.push(p.colors.length % 9); p.carried = p.colors.length; }
        break;
      case 'tp':
        if (p) {
          p.x = msg.x;
          p.y = msg.y;
        }
        break;
      case 'claim':
        if (p && sim.claimFor) sim.claimFor(p, msg.n | 0);
        break;
      case 'prism':
        if (p && sim.spawnPrism) sim.spawnPrism(p.x + 40, p.y);
        break;
      case 'time':
        if (Number.isFinite(msg.v)) sim.time = Math.max(sim.time, msg.v);
        break;
      case 'pct':
        sim.restoreNext(Math.max(0, Math.ceil(msg.v * sim.map.count) - sim.restored));
        break;
      case 'down':
        if (p) while (!p.down) sim.hurt(p, p.x + 1, p.y, null), (p.invuln = 0);
        break;
      case 'power':
        if (p && ['magnet', 'speed', 'shield'].includes(msg.type)) sim.powerups.push({ id: sim.nextId++, x: Math.round(p.x + 30), y: Math.round(p.y), type: msg.type });
        break;
      case 'chaser':
        if (p) {
          const e = sim.makeEnemy('chaser', p.x + 4, p.y);
          e.spawnT = 0;
        }
        break;
      case 'calm':
        sim.enemies.forEach((e) => (e.stun = 999));
        break;
      case 'peace': // no monsters at all from now on
        sim.enemyMul = { ...sim.enemyMul, chasers: 0 };
        sim.enemies = [];
        sim.pending = [];
        sim.hazards = [];
        break;
      case 'boss':
        if (sim.boss) Object.assign(sim.boss, { hp: 1, state: 'exposed', stateT: 99, stun: 0, spawnT: 0, x: msg.x, y: msg.y });
        break;
      default:
        break;
    }
  }

  input(client, msg) {
    if (this.sim) this.sim.addInput(client.id, msg);
  }
}
