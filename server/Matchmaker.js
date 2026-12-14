// Matchmaking: quick match into open public rooms, or private rooms by code.
// Open World rooms are persistent (never removed, restored from disk at
// startup); classic Team Up / Rival rooms disappear when empty.

import { Room } from './Room.js';
import { OpenWorldRoom } from './OpenWorldRoom.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I/O/0/1 confusion
const BOARD_EVERY_MS = 2000; // global leaderboard cache

export class Matchmaker {
  // persistence: a Persistence instance for Open World rooms (optional)
  constructor(persistence = null) {
    this.rooms = new Map(); // code -> room (every mode)
    this.byId = new Map(); // Open World room id -> room
    this.persistence = persistence;
    this.boardAt = 0;
    this.boardCache = null;
    if (persistence) {
      for (const rec of persistence.loadRooms()) {
        if (this.rooms.has(rec.code)) continue;
        this.register(new OpenWorldRoom({ persistence, rec, onBoard: (c) => this.boardFor(c) }));
      }
      if (this.byId.size) console.log(`[last-pixel] restored ${this.byId.size} Open World room(s)`);
    }
  }

  newCode() {
    let code;
    do {
      code = Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    return code;
  }

  register(room) {
    this.rooms.set(room.code, room);
    if (room.id) this.byId.set(room.id, room);
    return room;
  }

  create(isPublic, mode) {
    if (mode === 'openworld') return this.register(new OpenWorldRoom({ code: this.newCode(), isPublic, persistence: this.persistence, onBoard: (c) => this.boardFor(c) }));
    return this.register(new Room(this.newCode(), isPublic, (r) => this.rooms.delete(r.code), mode));
  }

  get openWorldRooms() {
    return [...this.byId.values()];
  }

  // Quick match only joins public rooms of the same mode
  quick(client, mode) {
    if (mode === 'openworld') return this.quickOpenWorld(client);
    let room = [...this.rooms.values()].find((r) => r.isPublic && r.open && r.mode === mode);
    if (!room) room = this.create(true, mode);
    room.add(client);
    return null;
  }

  // A returning player goes back to the public room where they own the most
  // ground (if it has space). Everyone else fills the fullest healthy public
  // room that still has space (37 players -> 10, 10, 10, 7), then an empty
  // saved room, then a new one. Never moves anyone who is already in a room.
  quickOpenWorld(client) {
    // Same player already inside a room (another tab): the client retries as a
    // guest, which the rules below then put in that same room
    if (this.openWorldRooms.some((r) => r.keyOnline(client.key))) return 'You are already playing in another tab';
    const joinable = this.openWorldRooms.filter((r) => r.isPublic && r.healthy && !r.canJoin(client.key));
    const groundIn = (r) => {
      const oid = r.sim.byKey.get(client.key);
      return oid ? r.sim.territory[oid - 1] : -1;
    };
    const home = joinable.filter((r) => groundIn(r) > 0).sort((a, b) => groundIn(b) - groundIn(a));
    joinable.sort((a, b) => b.count - a.count);
    const room = home[0] || joinable[0] || this.create(true, 'openworld');
    return room.add(client);
  }

  createPrivate(client, mode) {
    const room = this.create(false, mode);
    return room.add(client) || null;
  }

  join(client, code) {
    const room = this.rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return 'Room not found';
    if (room.mode === 'openworld') return room.add(client);
    if (!room.open) return room.state === 'playing' ? 'Match already in progress' : 'Room is full';
    room.add(client);
    return null;
  }

  // Back into the same Open World room after a lost connection
  rejoin(client, id) {
    const room = this.byId.get(String(id || ''));
    if (!room) return 'Room not found';
    return room.add(client);
  }

  // Global leaderboard: each player's best room by current ground, across
  // every Open World room. Private room codes are never shown.
  globalBoard() {
    const now = Date.now();
    if (this.boardCache && now - this.boardAt < BOARD_EVERY_MS) return this.boardCache;
    const best = new Map(); // key -> entry
    for (const room of this.openWorldRooms) {
      for (const o of room.sim.ownerSummaries()) {
        if (!o.tiles && !o.best) continue;
        const prev = best.get(o.key);
        if (!prev || o.tiles > prev.tiles) best.set(o.key, { key: o.key, name: o.name, tiles: o.tiles, best: Math.max(o.best, prev ? prev.best : 0), kills: o.kills, room: room.isPublic ? room.code : null });
      }
    }
    const ranked = [...best.values()].sort((a, b) => b.tiles - a.tiles || b.best - a.best);
    this.boardCache = { ranked, total: ranked.length, rooms: this.byId.size };
    this.boardAt = now;
    return this.boardCache;
  }

  // Top 10 plus the asking player's own rank (player keys never leave the server)
  boardFor(client) {
    const g = this.globalBoard();
    const strip = (e, i) => ({ rank: i + 1, name: e.name, tiles: e.tiles, best: e.best, kills: e.kills, room: e.room });
    const mine = client && client.key ? g.ranked.findIndex((e) => e.key === client.key) : -1;
    return { global: g.ranked.slice(0, 10).map(strip), me: mine >= 0 ? strip(g.ranked[mine], mine) : null, players: g.total };
  }

  saveAll() {
    for (const room of this.openWorldRooms) {
      room.save();
      room.close();
    }
  }

  get stats() {
    const ow = this.openWorldRooms;
    return {
      rooms: this.rooms.size,
      players: [...this.rooms.values()].reduce((a, r) => a + r.clients.size, 0),
      openWorld: { rooms: ow.length, players: ow.reduce((a, r) => a + r.clients.size, 0), unhealthy: ow.filter((r) => !r.healthy).length },
    };
  }
}
