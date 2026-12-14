// A persistent Open World room: up to 10 players drop in and out of one
// never-ending Rival world. No lobby: joining sends the full world state and
// the player is in. The room keeps running while anyone is inside, freezes
// (and saves) when empty, and is restored from disk after a restart.
//
// Capacity counts players inside plus seats held for players who just lost
// their connection (OPENWORLD.seatHold seconds), so a reconnect always fits.
// Node runs this single-threaded: canJoin() and add() happen in one
// synchronous step, so simultaneous joins can never pass 10.

import { randomUUID } from 'node:crypto';
import { Room, guardTick } from './Room.js';
import { OpenWorldSim } from '../src/net/sim/OpenWorldSim.js';
import { TICK_RATE, SNAPSHOT_EVERY, OPENWORLD, TEAM_NAMES } from '../src/net/sim/shared.js';

const HEALTHY_TICK_MS = 20; // average tick cost above this marks a room as unhealthy

export class OpenWorldRoom extends Room {
  // rec: a saved room record to restore, otherwise a new room is made
  constructor({ code, isPublic, persistence, rec = null, onBoard }) {
    super(rec ? rec.code : code, rec ? rec.isPublic : isPublic, () => {}, 'openworld');
    this.id = rec ? rec.id : randomUUID();
    this.created = rec ? rec.created : Date.now();
    this.persistence = persistence;
    this.onBoard = onBoard; // () -> global leaderboard data for this client
    this.state = 'playing';
    this.sim = new OpenWorldSim({ seed: (Math.random() * 1e9) | 0, settings: this.settings, saved: rec ? rec.sim : null });
    this.holds = new Map(); // player key -> timeout id (seat kept for a reconnect)
    this.tickMs = 0;
    this.saveT = 0;
    this.boardT = 0;
    if (!rec) this.save();
  }

  get count() {
    return this.clients.size + this.holds.size;
  }

  get healthy() {
    return this.tickMs < HEALTHY_TICK_MS;
  }

  // Classic rooms use `open` for quick match; Open World rooms use canJoin(key)
  get open() {
    return this.count < OPENWORLD.maxPlayers;
  }

  keyOnline(key) {
    for (const c of this.clients.values()) if (c.key === key) return true;
    return false;
  }

  // null when the player can join, otherwise the reason they can't
  canJoin(key) {
    if (this.keyOnline(key)) return 'You are already in this room in another tab';
    const held = this.holds.has(key) ? 1 : 0;
    if (this.count - held >= OPENWORLD.maxPlayers) return `Room is full (${OPENWORLD.maxPlayers}/${OPENWORLD.maxPlayers})`;
    return null;
  }

  add(client) {
    const err = this.canJoin(client.key);
    if (err) return err;
    const seat = this.sim.addPlayer({ id: client.id, name: client.name, key: client.key });
    if (!seat) return 'Room is full';
    if (this.holds.has(client.key)) {
      clearTimeout(this.holds.get(client.key));
      this.holds.delete(client.key);
    }
    client.slot = seat.slot;
    client.room = this;
    this.clients.set(client.id, client);
    client.send(JSON.stringify(this.startMessage(client)));
    this.broadcastLobby();
    this.broadcastRoster();
    if (!this.timer) this.timer = setInterval(() => guardTick(this), 1000 / TICK_RATE);
    return null;
  }

  startMessage() {
    const sim = this.sim;
    return {
      t: 'start',
      mode: 'openworld',
      room: this.roomInfo(),
      seed: sim.seed,
      stations: sim.stationTiles,
      needed: sim.needed,
      matchTime: 0,
      settings: sim.settings,
      ...sim.fullState(),
    };
  }

  // hold: keep the seat for a reconnect (lost connection, not a deliberate leave)
  remove(client, hold = false) {
    if (!this.clients.has(client.id)) return;
    this.clients.delete(client.id);
    client.room = null;
    this.sim.removePlayer(client.id);
    if (hold && client.key) {
      clearTimeout(this.holds.get(client.key));
      this.holds.set(
        client.key,
        setTimeout(() => {
          this.holds.delete(client.key);
          this.broadcastLobby();
        }, OPENWORLD.seatHold * 1000)
      );
    }
    if (!this.clients.size) {
      // Freeze the world until someone comes back
      clearInterval(this.timer);
      this.timer = null;
      this.save();
      return;
    }
    this.broadcastLobby();
    this.broadcastRoster();
  }

  roomInfo() {
    return { id: this.id, code: this.code, public: this.isPublic, players: this.clients.size, held: this.holds.size, max: OPENWORLD.maxPlayers };
  }

  lobbyState() {
    return {
      t: 'room',
      ...this.roomInfo(),
      mode: 'openworld',
      state: 'playing',
      host: null,
      min: 1,
      settings: this.settings,
      players: [...this.clients.values()].map((c) => ({ id: c.id, name: c.name, slot: c.slot, color: TEAM_NAMES[c.slot] })),
    };
  }

  broadcastRoster() {
    this.broadcast({ t: 'roster', players: this.sim.roster(), owners: this.sim.ownerColors() });
  }

  start() {
    return 'Open World rooms are always running';
  }

  setSettings() {
    return 'Open World rooms have fixed settings';
  }

  tick() {
    const t0 = performance.now();
    const sim = this.sim;
    sim.step();
    if (sim.tick % SNAPSHOT_EVERY === 0) this.broadcast(sim.snapshot());
    const dt = 1 / TICK_RATE;
    this.boardT -= dt;
    if (this.boardT <= 0) {
      this.boardT = OPENWORLD.boardEvery;
      this.sendBoards();
    }
    this.saveT -= dt;
    if (this.saveT <= 0) {
      this.saveT = OPENWORLD.saveEvery;
      if (sim.dirty) this.save();
    }
    this.tickMs = this.tickMs * 0.95 + (performance.now() - t0) * 0.05;
  }

  sendBoards() {
    const room = this.sim.board();
    for (const c of this.clients.values()) c.send(JSON.stringify({ t: 'lb', room, ...this.onBoard(c) }));
  }

  save() {
    if (!this.persistence) return;
    try {
      this.persistence.saveRoom({ id: this.id, code: this.code, isPublic: this.isPublic, created: this.created, settings: this.settings, sim: this.sim.save() });
      this.sim.dirty = false;
    } catch (err) {
      console.error(`[openworld] save failed for room ${this.code}: ${err.message}`);
    }
  }

  // On shutdown: nothing is held any more
  close() {
    for (const t of this.holds.values()) clearTimeout(t);
    this.holds.clear();
    clearInterval(this.timer);
    this.timer = null;
  }
}
