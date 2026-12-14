// Authoritative Open World simulation: a persistent Rival room for up to 10
// players. There is no timer and no winner. Players join and leave at any
// time; each player is an *owner* (a persistent id 1..250 tied to their player
// key), and their ground stays theirs while they are offline. Offline ground is
// cheaper for others to take. Ten cores are spread over the map: a joining
// player takes a free one (their previous core when it is free).
//
// Built on RivalSim: claims, tails, knock-outs, the Prism and the snapshot
// format are reused. This class adds seating, owners, save/restore and the
// leaderboard.

import { ZONE_RADIUS, WORLD_W, WORLD_H } from '../../config.js';
import { DT, OPENWORLD, OPENWORLD_CORES, RIVAL, sanitizeSettings } from './shared.js';
import { RivalSim } from './RivalSim.js';
import { TeamUpSim } from './TeamUpSim.js';

const SAVE_VERSION = 1;
const b64 = (u8) => Buffer.from(u8).toString('base64');
const fromB64 = (s, n) => {
  const out = new Uint8Array(n);
  if (typeof s === 'string') out.set(Buffer.from(s, 'base64').subarray(0, n));
  return out;
};

export function newOwnerStats() {
  return { collected: 0, deposited: 0, claimed: 0, taken: 0, kills: 0, knocked: 0, stuns: 0, downs: 0, prisms: 0, revives: 0, bossHits: 0, powers: 0 };
}

export class OpenWorldSim extends RivalSim {
  // saved: the object returned by save(), to restore a room
  constructor({ seed, settings, saved = null }) {
    super({ seed: saved ? saved.seed : seed, players: [], settings, cores: OPENWORLD_CORES, ownerCap: OPENWORLD.maxOwners });
    this.mode = 'openworld';
    this.matchTime = 0;
    this.n = 1;
    // Claims scale as if the room were full, so ground means the same at any head count
    const claimable = this.map.count - this.plazaCount;
    this.needed = RIVAL.depositsPerPlayer * OPENWORLD.maxPlayers;
    this.tilesPerPixel = Math.max(2, Math.ceil(claimable / this.needed));
    this.owners = new Map(); // oid -> { oid, key, name, core, lastSeen, best, stats }
    this.byKey = new Map(); // player key -> oid
    this.nextPrism = OPENWORLD.prismEvery / 2;
    this.prismSpawned = true; // RivalSim's half-time Prism is replaced by nextPrism
    this.dirty = false;
    this.updatePixelTarget();
    if (saved) this.restore(saved);
  }

  sanitize(settings) {
    return sanitizeSettings(settings, undefined, 'openworld');
  }

  // ------------------------------------------------------------ seating

  freeSlot() {
    const used = new Set([...this.players.values()].map((p) => p.slot));
    for (let s = 0; s < OPENWORLD.maxPlayers; s++) if (!used.has(s)) return s;
    return -1;
  }

  freeCore(prefer) {
    if (prefer >= 0 && prefer < this.stations.length && !this.coreOid.has(prefer)) return prefer;
    for (let c = 0; c < this.stations.length; c++) if (!this.coreOid.has(c)) return c;
    return -1;
  }

  // Owner id for a player key: their old one, a free one, or a recycled one
  ownerFor(key, name) {
    const known = this.byKey.get(key);
    if (known) {
      const o = this.owners.get(known);
      o.name = name;
      return o;
    }
    let oid = 0;
    for (let i = 1; i <= OPENWORLD.maxOwners; i++) {
      if (!this.owners.has(i)) {
        oid = i;
        break;
      }
    }
    if (!oid) oid = this.recycleOwner();
    if (!oid) return null;
    const o = { oid, key, name, core: -1, lastSeen: Date.now(), best: 0, stats: newOwnerStats() };
    this.owners.set(oid, o);
    this.byKey.set(key, oid);
    return o;
  }

  // Free the offline owner with the least ground (their tiles return to the void)
  recycleOwner() {
    const online = new Set([...this.players.values()].map((p) => p.oid));
    let worst = null;
    for (const o of this.owners.values()) {
      if (online.has(o.oid)) continue;
      const t = this.territory[o.oid - 1];
      if (!worst || t < this.territory[worst.oid - 1] || (t === this.territory[worst.oid - 1] && o.lastSeen < worst.lastSeen)) worst = o;
    }
    if (!worst) return 0;
    for (let i = 0; i < this.map.count; i++) if (this.owner[i] === worst.oid) this.setOwner(i, 0);
    this.owners.delete(worst.oid);
    this.byKey.delete(worst.key);
    return worst.oid;
  }

  // A player joins: { id, name, key }. Returns their seat, or null when full.
  addPlayer({ id, name, key }) {
    if (this.players.has(id)) return this.seatOf(this.players.get(id));
    if (this.players.size >= OPENWORLD.maxPlayers) return null;
    const slot = this.freeSlot();
    const owner = this.ownerFor(key, name);
    const core = this.freeCore(owner ? owner.core : -1);
    if (slot < 0 || core < 0 || !owner) return null;
    const p = this.makePlayer({ id, name, slot }, 0, 0);
    this.players.set(id, p);
    this.seatPlayer(p, core, owner.oid, true); // plaza ownership goes out to everyone in the room
    p.stats = owner.stats; // cumulative stats live on the owner (saved with the room)
    p.invuln = 2.5;
    owner.core = core;
    owner.lastSeen = Date.now();
    this.ptr[core] = 0; // claims restart from this core's centre
    this.n = Math.max(1, this.players.size);
    this.updatePixelTarget();
    this.dirty = true;
    this.emit('join', id);
    return this.seatOf(p);
  }

  seatOf(p) {
    return { id: p.id, name: p.name, slot: p.slot, core: p.core, oid: p.oid };
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    if (p.prism) this.dropPrism(p);
    TeamUpSim.prototype.removePlayer.call(this, id); // drops carried pixels, emits 'left'
    const owner = this.owners.get(p.oid);
    if (owner) {
      owner.lastSeen = Date.now();
      owner.best = Math.max(owner.best, this.territory[p.oid - 1]);
    }
    // The core is free again: its plaza goes neutral but stays restored
    this.coreOid.delete(p.core);
    for (let i = 0; i < this.map.count; i++) {
      if (this.plazaCore[i] !== p.core) continue;
      this.setOwner(i, 0);
      this.setTile(i, 1);
    }
    this.n = Math.max(1, this.players.size);
    this.updatePixelTarget();
    this.dirty = true;
  }

  updatePixelTarget() {
    this.pixelTarget = Math.round(70 + 25 * Math.max(2, this.players.size));
  }

  // Offline ground is cheaper to take
  stealCost(o) {
    for (const p of this.players.values()) if (p.oid === o) return RIVAL.stealCost;
    return OPENWORLD.offlineStealCost;
  }

  setOwner(i, o, record = true) {
    if (this.owner[i] !== o) this.dirty = true;
    super.setOwner(i, o, record);
  }

  // ------------------------------------------------------------ monsters

  // Only your own core keeps you safe; other players' cores and empty cores don't
  safeFor(p) {
    const st = this.stations[p.core];
    return !!st && (st.x - p.x) ** 2 + (st.y - p.y) ** 2 < ZONE_RADIUS ** 2;
  }

  // Monsters may walk into any core (a core only protects its owner)
  keepOutOfHome() {}

  // A chaser whose target is safe at home wanders off (TeamUpSim.roamAway)
  homeOf(p) {
    return this.stations[p.core];
  }

  // A steady 3 monsters (4 with 5+ players); one becomes a glitch once the world is waking up
  director() {
    const want = this.players.size >= 5 ? OPENWORLD.enemiesMany : OPENWORLD.enemies;
    const count = (k) => this.enemies.filter((e) => e.kind === k && e.alive).length + this.pending.filter((q) => q.kind === k).length;
    const glitches = this.percent > 0.08 ? 1 : 0;
    this.spawnCooldown -= DT;
    if (this.spawnCooldown > 0 || count('chaser') + count('glitch') >= want) return;
    this.queueEnemy(count('glitch') < glitches ? 'glitch' : 'chaser');
    this.spawnCooldown = 2;
  }

  // ------------------------------------------------------------- prism

  updatePrism() {
    if (!this.prism && this.time >= this.nextPrism && this.players.size) {
      this.spawnPrism();
      this.nextPrism = Infinity; // the next one is scheduled once this one is banked
    }
    super.updatePrism();
  }

  updateDeposits() {
    const had = this.prism;
    super.updateDeposits();
    if (had && !this.prism) this.nextPrism = this.time + OPENWORLD.prismEvery;
  }

  // ------------------------------------------------------------- match

  // Persistent: never ends
  finish() {}

  step() {
    this.tick++;
    if (!this.players.size) return; // an empty room is frozen
    this.time += DT;
    this.updatePlayers();
    for (const p of this.players.values()) if (!p.down) p.tail.push(p.x, p.y);
    this.updateChecks();
    this.updateTailHits();
    this.updatePickups();
    this.updatePrism();
    this.updateDeposits();
    this.updateRepairAndRevive();
    this.updatePowers();
    this.updateEnemies();
    this.director();
    this.checkMilestones();
    for (const p of this.players.values()) {
      const o = this.owners.get(p.oid);
      if (o) o.best = Math.max(o.best, this.territory[p.oid - 1]);
    }
  }

  // ----------------------------------------------------------- network

  roster() {
    return [...this.players.values()].map((p) => this.seatOf(p));
  }

  snapshot() {
    const snap = super.snapshot();
    delete snap.tr; // owners are sent in the leaderboard instead
    delete snap.mt;
    delete snap.fn;
    return snap;
  }

  // Everything a joining client needs on top of the seed-generated map
  fullState() {
    return {
      tiles: b64(this.tile),
      owner: b64(this.owner),
      pixels: [...this.pixels.values()].map((p) => [p.id, Math.round(p.x), Math.round(p.y), p.c]),
      players: this.roster(),
      owners: this.ownerColors(),
      prism: this.prism ? [this.prism.x, this.prism.y, this.prism.carrier] : null,
      time: Math.round(this.time),
    };
  }

  // oid -> colour slot for owners online right now (offline ground is drawn grey)
  ownerColors() {
    return [...this.players.values()].map((p) => [p.oid, p.slot]);
  }

  // Room leaderboard: top owners by ground, online or not
  board(limit = 10) {
    const online = new Map([...this.players.values()].map((p) => [p.oid, p]));
    return [...this.owners.values()]
      .map((o) => ({ oid: o.oid, name: o.name, tiles: this.territory[o.oid - 1], best: o.best, kills: o.stats.kills, online: online.has(o.oid), slot: online.get(o.oid)?.slot ?? -1, id: online.get(o.oid)?.id ?? 0 }))
      .filter((e) => e.tiles > 0 || e.online)
      .sort((a, b) => b.tiles - a.tiles || b.best - a.best)
      .slice(0, limit);
  }

  // Per owner key, for the global leaderboard
  ownerSummaries() {
    return [...this.owners.values()].map((o) => ({ key: o.key, name: o.name, tiles: this.territory[o.oid - 1], best: Math.max(o.best, this.territory[o.oid - 1]), kills: o.stats.kills }));
  }

  // ---------------------------------------------------------- persistence

  save() {
    return {
      version: SAVE_VERSION,
      seed: this.seed,
      time: this.time,
      nextPrism: Number.isFinite(this.nextPrism) ? this.nextPrism - this.time : OPENWORLD.prismEvery,
      tile: b64(this.tile),
      owner: b64(this.owner),
      owners: [...this.owners.values()].map((o) => ({ ...o, best: Math.max(o.best, this.territory[o.oid - 1]) })),
    };
  }

  restore(saved) {
    if (!saved || saved.version !== SAVE_VERSION) return;
    this.time = Number(saved.time) || 0;
    this.nextPrism = this.time + (Number(saved.nextPrism) || OPENWORLD.prismEvery);
    const tile = fromB64(saved.tile, this.map.count);
    const owner = fromB64(saved.owner, this.map.count);
    this.territory.fill(0);
    for (let i = 0; i < this.map.count; i++) {
      // Plazas are neutral until someone sits at that core
      const o = this.plazaCore[i] >= 0 ? 0 : owner[i];
      this.owner[i] = o;
      if (o) this.territory[o - 1]++;
      this.setTile(i, this.plazaCore[i] >= 0 ? 1 : o ? 1 : tile[i] === 2 ? 2 : 0);
    }
    this.coreOid.clear();
    for (const o of saved.owners || []) {
      if (!(o.oid >= 1 && o.oid <= OPENWORLD.maxOwners) || typeof o.key !== 'string') continue;
      const rec = { oid: o.oid, key: o.key, name: String(o.name || 'PLAYER').slice(0, 12), core: o.core | 0, lastSeen: o.lastSeen || 0, best: o.best | 0, stats: { ...newOwnerStats(), ...(o.stats || {}) } };
      this.owners.set(rec.oid, rec);
      this.byKey.set(rec.key, rec.oid);
    }
    this.dirty = false;
  }
}
