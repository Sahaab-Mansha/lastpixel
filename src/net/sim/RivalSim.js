// Authoritative Rival simulation (runs on the server): competitive territory.
// 2-4 players each own a core. Every deposit claims tiles outward from your
// own core in your colour; once borders meet, deposits overwrite the rival
// tiles nearest to you. No hearts: one hit knocks you out and you respawn at
// your core. Carried pixels form a snake tail; a rival who dashes into you, or
// whose tail you walk into, takes all your pixels. A monster knock-out drops
// them on the ground. Most territory when the clock runs out wins.
//
// Built on TeamUpSim: movement, pixels, enemies, power-ups and the snapshot
// format are shared; this class replaces deposits, tile ownership, downs
// (timed respawn at your core instead of revives) and the end of the match.

import { TILE, WORLD_W, WORLD_H, ZONE_RADIUS, PLAYER, POWERS, MILESTONES } from '../../config.js';
import { DT, PLAYER_HP, RIVAL_CORES, RIVAL, TailPath, rivalLoad, round1, sanitizeSettings } from './shared.js';
import { TeamUpSim } from './TeamUpSim.js';
import { mulberry32 } from '../../core/Random.js';

const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

export class RivalSim extends TeamUpSim {
  // cores / ownerCap are for subclasses (Open World); classic Rival uses the
  // corner cores and one owner id per player (owner id = colour slot + 1).
  constructor({ seed, players, settings, cores, ownerCap = 4 }) {
    // Cores are assigned in join order (sorted by colour slot): 2 players get opposite corners
    const sorted = [...players].sort((a, b) => a.slot - b.slot);
    super({ seed, players: sorted, settings, stations: cores || RIVAL_CORES.slice(0, Math.max(2, sorted.length)) });
    this.mode = 'rival';
    this.coreOid = new Map(); // core index -> owner id of the player holding it

    // Tile ownership: 0 = nobody, otherwise an owner id (1..ownerCap)
    this.owner = new Uint8Array(this.map.count);
    this.territory = new Array(ownerCap).fill(0); // tiles per owner id (index = id - 1)
    this.tileClaims = []; // flat [tile, owner, ...] since the last snapshot
    this.plazaCore = new Int8Array(this.map.count).fill(-1);
    for (let i = 0; i < this.map.count; i++) if (this.map.terrain[i] === 'plaza') this.plazaCore[i] = this.nearestCore(i);
    sorted.forEach((pl, i) => this.seatPlayer(this.players.get(pl.id), i, pl.slot + 1));

    // Claim order per core: distance from the core with seeded organic jitter.
    // rank[c][tile] = position of the tile in core c's order.
    const rnd = mulberry32(seed ^ 0x5f3759df);
    const jitter = new Float32Array(this.map.count).map(() => rnd() * 2.2);
    this.order = [];
    this.rank = [];
    this.ptr = [];
    for (let c = 0; c < this.stations.length; c++) {
      const ct = this.stationTiles[c];
      const keys = new Float32Array(this.map.count);
      for (let i = 0; i < this.map.count; i++) {
        const tx = (i % this.map.w) + 0.5;
        const ty = Math.floor(i / this.map.w) + 0.5;
        keys[i] = Math.hypot(tx - ct.tx, (ty - ct.ty) * 1.2) + jitter[i];
      }
      const order = Int32Array.from({ length: this.map.count }, (_, i) => i).sort((a, b) => keys[a] - keys[b]);
      const rank = new Int32Array(this.map.count);
      order.forEach((t, k) => (rank[t] = k));
      this.order.push(order);
      this.rank.push(rank);
      this.ptr.push(0);
    }

    const claimable = this.map.count - this.plazaCount;
    this.needed = RIVAL.depositsPerPlayer * this.n;
    this.tilesPerPixel = Math.max(2, Math.ceil(claimable / this.needed));

    this.prism = null; // { x, y, carrier }
    this.prismSpawned = false;
    this.finalStarted = false;
    this.overtime = false;
    this.winner = null;
  }

  sanitize(settings) {
    return sanitizeSettings(settings, undefined, 'rival');
  }

  // Put player p on core c as owner id oid: their plaza takes their colour
  seatPlayer(p, c, oid, record = false) {
    p.core = c;
    p.oid = oid;
    this.coreOid.set(c, oid);
    const st = this.stations[c];
    Object.assign(p, newRivalFields(), { x: st.x, y: st.y + 40 });
    p.tail.reset(p.x, p.y);
    for (let i = 0; i < this.map.count; i++) if (this.plazaCore[i] === c) this.setOwner(i, oid, record);
  }

  // Credits to claim a tile owned by owner o (unowned tiles cost 1)
  stealCost() {
    return RIVAL.stealCost;
  }

  // Players with their core index, sent in the start message
  startPlayers() {
    return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, slot: p.slot, core: p.core }));
  }

  nearestCore(i) {
    const tx = (i % this.map.w) + 0.5;
    const ty = Math.floor(i / this.map.w) + 0.5;
    let best = 0;
    let bd = Infinity;
    this.stationTiles.forEach((s, c) => {
      const d = Math.hypot(tx - s.tx, ty - s.ty);
      if (d < bd) {
        bd = d;
        best = c;
      }
    });
    return best;
  }

  get leader() {
    let best = null;
    for (const p of this.players.values()) if (!best || this.territory[p.oid - 1] > this.territory[best.oid - 1]) best = p;
    return best;
  }

  capacityOf() {
    return RIVAL.capacity;
  }

  loadOf(p) {
    return rivalLoad(p.colors.length, p.prism);
  }

  // Not used in Rival: a down player respawns on their own
  onAllDown() {}

  // Power-ups appear in the contested middle of the map, outside every core
  powerSpot() {
    for (let k = 0; k < 30; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = 40 + Math.random() * 200;
      const x = WORLD_W / 2 + Math.cos(a) * r;
      const y = WORLD_H / 2 + Math.sin(a) * r * 0.75;
      if (this.map.isFree(x, y) && !this.inHome(x, y, 30) && !this.powerups.some((u) => dist(u.x, u.y, x, y) < 80)) return { x, y };
    }
    return { x: WORLD_W / 2, y: WORLD_H / 2 };
  }

  // Enemies lean toward the leader (comeback pressure)
  nearestAlive(x, y) {
    const lead = this.leader;
    const ahead = lead && this.territory[lead.oid - 1] > this.map.count * 0.08 + Math.max(0, ...[...this.players.values()].filter((q) => q !== lead).map((q) => this.territory[q.oid - 1]));
    let best = null;
    let bd = Infinity;
    for (const p of this.players.values()) {
      if (p.down) continue;
      let d = dist(x, y, p.x, p.y) + (this.safeFor(p) ? 100000 : 0);
      if (ahead && p === lead) d -= RIVAL.leaderBias;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  // ------------------------------------------------------------- tiles

  setOwner(i, o, record = true) {
    const prev = this.owner[i];
    if (prev === o) return;
    if (prev) {
      this.territory[prev - 1]--;
      // The previous owner lost this tile: their claim pointer may need to come back
      const pc = this.coreOfOwner(prev);
      if (pc >= 0) this.ptr[pc] = Math.min(this.ptr[pc], this.rank[pc][i]);
    }
    if (o) this.territory[o - 1]++;
    this.owner[i] = o;
    // Owned tiles are always restored; losing the owner returns a tile to the void
    this.setTile(i, o ? 1 : 0);
    if (record) this.tileClaims.push(i, o);
  }

  coreOfOwner(oid) {
    for (const [c, o] of this.coreOid) if (o === oid) return c;
    return -1;
  }

  // Spend `credits` tile credits claiming tiles for player p, nearest to their
  // core first. Unowned (void or corrupted) tiles cost 1, rival tiles cost
  // RIVAL.stealCost. Leftover credits carry over to the next deposit.
  claimFor(p, credits) {
    const c = p.core;
    const me = p.oid;
    const order = this.order[c];
    let budget = credits + p.credit;
    let claimed = 0;
    let stolen = 0;
    while (budget > 0) {
      // Skip tiles that are already ours or can never change hands (a rival's plaza)
      while (this.ptr[c] < order.length) {
        const t = order[this.ptr[c]];
        if (this.owner[t] === me || this.plazaCore[t] >= 0) this.ptr[c]++;
        else break;
      }
      if (this.ptr[c] >= order.length) break;
      const t = order[this.ptr[c]];
      const cost = this.owner[t] ? this.stealCost(this.owner[t]) : 1;
      if (budget < cost) break;
      budget -= cost;
      if (this.owner[t]) stolen++;
      this.setOwner(t, me);
      claimed++;
    }
    p.credit = Math.max(0, Math.min(budget, RIVAL.stealCost));
    p.stats.claimed += claimed;
    p.stats.taken += stolen;
    return claimed;
  }

  corruptAround(x, y, r, max) {
    const hits = this.tilesNear(x, y, r, 1).filter((i) => this.plazaCore[i] < 0);
    hits.sort(() => Math.random() - 0.5);
    const list = hits.slice(0, max);
    list.forEach((i) => {
      this.setOwner(i, 0, false);
      this.setTile(i, 2);
      this.tileCorrupts.push(i);
    });
    return list.length;
  }

  // ----------------------------------------------------------- players

  updateDeposits() {
    const mult = this.finalStarted ? 2 : 1;
    for (const p of this.players.values()) {
      if (p.down) continue;
      const core = this.stations[p.core];
      if (dist(core.x, core.y, p.x, p.y) >= ZONE_RADIUS) continue;
      if (p.prism) {
        p.prism = 0;
        this.prism = null;
        p.stats.prisms++;
        const n = this.claimFor(p, RIVAL.prismValue * this.tilesPerPixel * mult);
        this.score += 500;
        this.emit('prismdep', p.id, n);
        continue;
      }
      if (!p.colors.length) continue;
      p.depositT -= DT;
      if (p.depositT > 0) continue;
      p.depositT = 0.065;
      const c = p.colors.pop();
      p.carried = p.colors.length;
      p.stats.deposited++;
      this.score += 50;
      this.claimFor(p, this.tilesPerPixel * mult);
      this.emit('dep', p.id, p.core, c);
    }
  }

  // Walking over corrupted ground claims it for you; downed players respawn at their core.
  updateRepairAndRevive() {
    for (const p of this.alivePlayers) {
      if (!this.corrupted.size) break;
      const near = this.tilesNear(p.x, p.y, 44, 2);
      near.forEach((i) => this.setOwner(i, p.oid));
      p.stats.claimed += near.length;
    }
    for (const p of this.players.values()) {
      if (p.checkImmune > 0) p.checkImmune -= DT;
      if (p.tailImmune > 0) p.tailImmune -= DT;
      if (!p.down) continue;
      p.reviveT += DT;
      if (p.reviveT >= RIVAL.respawn) {
        const st = this.stations[p.core];
        Object.assign(p, { down: false, hp: PLAYER_HP, invuln: 2.5, reviveT: 0, x: st.x, y: st.y + 30, vx: 0, vy: 0, knockT: 0, dashT: 0 });
        p.tail.reset(p.x, p.y);
        this.emit('respawn', p.id);
      }
    }
  }

  // Monsters and hazards: one hit knocks you out (a shield still blocks it)
  hurt(p, fromX, fromY, enemy) {
    if (p.power === POWERS.shield.code) return super.hurt(p, fromX, fromY, enemy);
    for (const e of this.enemies) {
      if (e.kind === 'chaser') {
        e.retreat = Math.max(e.retreat, 2.2);
        e.chaseT = 0;
      }
    }
    this.emit('hit', p.id);
    this.knockOut(p, null, 'monster');
  }

  // Down until the respawn timer runs out. A rival killer takes every pixel
  // (up to their capacity, the rest scatter); otherwise they fall where you were.
  knockOut(p, killer, how) {
    const lost = p.colors.splice(0);
    Object.assign(p, { hp: 0, down: true, reviveT: 0, vx: 0, vy: 0, knockT: 0, dashT: 0, carried: 0 });
    p.stats.downs++;
    if (p.prism) this.dropPrism(p);
    let got = 0;
    if (killer) {
      got = Math.min(lost.length, Math.max(0, this.capacityOf(killer) - killer.colors.length));
      killer.colors.push(...lost.slice(0, got));
      killer.carried = killer.colors.length;
      killer.stats.kills++;
      killer.stats.knocked += got;
    }
    if (lost.length > got) this.scatterPixels(p.x, p.y, lost.slice(got));
    this.emit('down', p.id, killer ? killer.id : 0, got, how);
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (p && p.prism) this.dropPrism(p);
    super.removePlayer(id);
    // Last one standing wins by forfeit
    if (!this.over && this.players.size === 1) this.finish('forfeit');
  }

  // Dash into a rival to knock them out and take their pixels. You're safe
  // inside your own core, while dashing yourself, and just after respawning.
  updateChecks() {
    const list = [...this.players.values()];
    for (const a of list) {
      if (a.down || a.dashT <= 0) continue;
      for (const b of list) {
        if (b === a || b.down || b.dashT > 0 || b.invuln > 0 || b.checkImmune > 0) continue;
        if (dist(a.x, a.y, b.x, b.y) > PLAYER.radius * 2 + 6) continue;
        const home = this.stations[b.core];
        if (dist(home.x, home.y, b.x, b.y) < ZONE_RADIUS) continue;
        if (b.power === POWERS.shield.code) {
          b.power = 0;
          b.powerT = 0;
          b.checkImmune = RIVAL.checkImmune;
          const l = dist(a.x, a.y, b.x, b.y) || 1;
          b.vx = ((b.x - a.x) / l) * RIVAL.checkKnock;
          b.vy = ((b.y - a.y) / l) * RIVAL.checkKnock;
          b.knockT = 0.24;
          this.emit('shield', b.id);
          continue;
        }
        this.knockOut(b, a, 'dash');
      }
    }
  }

  // ------------------------------------------------------------- tails

  // Where tail pixel i of player p is (the same spot the client draws it)
  tailPoint(p, i) {
    return p.tail.at(RIVAL.tailFirst + i * RIVAL.tailGap);
  }

  // Walk into a rival's tail (not dashing, not inside any core) and you're
  // knocked out: all the pixels you carry join their tail. A shield blocks it.
  updateTailHits() {
    const list = [...this.players.values()];
    const r2 = RIVAL.tailHitR ** 2;
    for (const a of list) {
      if (a.down || a.dashT > 0 || a.invuln > 0 || a.tailImmune > 0) continue;
      if (this.inHome(a.x, a.y)) continue;
      for (const b of list) {
        if (b === a || b.down || b.colors.length <= RIVAL.tailSkip) continue;
        // Quick reject: the whole tail is within this distance of b
        if (dist(a.x, a.y, b.x, b.y) > RIVAL.tailFirst + RIVAL.tailGap * b.colors.length + 30) continue;
        let hit = null;
        for (let i = RIVAL.tailSkip; i < b.colors.length; i++) {
          const s = this.tailPoint(b, i);
          if ((s.x - a.x) ** 2 + (s.y - a.y) ** 2 < r2) {
            hit = s;
            break;
          }
        }
        if (!hit || this.inHome(hit.x, hit.y)) continue;
        this.tailCrash(a, b, hit);
        break;
      }
    }
  }

  tailCrash(a, b, hit) {
    if (a.power === POWERS.shield.code) {
      // The shield takes the crash: bounce off the tail
      a.power = 0;
      a.powerT = 0;
      a.tailImmune = RIVAL.tailImmune;
      const l = dist(a.x, a.y, hit.x, hit.y) || 1;
      a.vx = ((a.x - hit.x) / l) * 260;
      a.vy = ((a.y - hit.y) / l) * 260;
      a.knockT = 0.18;
      this.emit('shield', a.id);
      return;
    }
    this.knockOut(a, b, 'tail');
  }

  // ------------------------------------------------------------- prism

  spawnPrism(x, y) {
    if (x === undefined) {
      for (let k = 0; k < 40; k++) {
        x = WORLD_W / 2 + (Math.random() - 0.5) * 120;
        y = WORLD_H / 2 + (Math.random() - 0.5) * 90;
        if (this.map.isFree(x, y)) break;
      }
    }
    this.prism = { x: Math.round(x), y: Math.round(y), carrier: 0, lock: 0.5 };
    this.prismSpawned = true;
    this.emit('prism', this.prism.x, this.prism.y);
  }

  dropPrism(p) {
    p.prism = 0;
    const x = Math.min(WORLD_W - 30, Math.max(30, p.x + (Math.random() - 0.5) * 60));
    const y = Math.min(WORLD_H - 30, Math.max(30, p.y + (Math.random() - 0.5) * 60));
    this.prism = { x: Math.round(x), y: Math.round(y), carrier: 0, lock: 0.8 };
    this.emit('prismdrop', p.id);
  }

  updatePrism() {
    if (!this.prismSpawned && this.time >= this.matchTime / 2) this.spawnPrism();
    const z = this.prism;
    if (!z) return;
    if (z.carrier) {
      const p = this.players.get(z.carrier);
      if (!p || !p.prism) this.prism = null;
      else {
        z.x = Math.round(p.x);
        z.y = Math.round(p.y);
      }
      return;
    }
    if (z.lock > 0) {
      z.lock -= DT;
      return;
    }
    for (const p of this.players.values()) {
      if (p.down || dist(p.x, p.y, z.x, z.y) > RIVAL.prismPickR) continue;
      p.prism = 1;
      z.carrier = p.id;
      this.emit('prismpick', p.id);
      break;
    }
  }

  // ------------------------------------------------------------- match

  // World milestones still bring the scenery to life, but heal nobody and wake no boss
  checkMilestones() {
    let lvl = this.level;
    while (lvl < 3 && this.percent >= MILESTONES[lvl]) lvl++;
    for (let l = this.level + 1; l <= lvl; l++) this.emit('milestone', l);
    this.level = lvl;
  }

  standings() {
    return [...this.players.values()].sort((a, b) => this.territory[b.oid - 1] - this.territory[a.oid - 1]);
  }

  finish(reason) {
    if (this.over) return;
    const ranked = this.standings();
    const top = ranked[0];
    const tie = ranked[1] && this.territory[ranked[1].oid - 1] === this.territory[top.oid - 1];
    this.winner = tie ? null : top;
    this.phase = this.winner ? 'won' : 'lost';
    this.reason = tie ? 'draw' : reason;
    if (this.winner) this.winner.stats.wins = 1;
    this.emit('end', this.winner ? this.winner.id : 0, this.reason);
  }

  step() {
    if (this.over) return;
    this.tick++;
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
    if (this.over) return;

    const left = this.matchTime - this.time;
    if (!this.finalStarted && left <= RIVAL.finalStretch) {
      this.finalStarted = true;
      this.emit('final');
    }
    const lead = this.leader;
    if (lead && this.territory[lead.oid - 1] >= this.map.count * RIVAL.domination) this.finish('domination');
    else if (left <= 0) {
      const ranked = this.standings();
      const tie = ranked[1] && this.territory[ranked[1].oid - 1] === this.territory[ranked[0].oid - 1];
      if (tie && !this.overtime) {
        this.overtime = true;
        this.matchTime += RIVAL.overtime;
        this.emit('overtime');
      } else this.finish(this.overtime ? 'overtime' : 'time');
    }
  }

  // ----------------------------------------------------------- network

  snapshot() {
    const snap = super.snapshot();
    // Players: append the Prism flag
    const byId = new Map([...this.players.values()].map((p) => [p.id, p]));
    for (const row of snap.p) {
      const p = byId.get(row[0]);
      row[14] = p && p.down ? Math.round((p.reviveT / RIVAL.respawn) * 100) : 0; // respawn progress
      row.push(p?.prism ? 1 : 0);
    }
    snap.mt = this.matchTime; // changes on overtime
    snap.tw = this.tileClaims;
    snap.tr = this.territory.slice();
    snap.pz = this.prism ? [this.prism.x, this.prism.y, this.prism.carrier] : null;
    snap.fn = this.finalStarted ? 1 : 0;
    this.tileClaims = [];
    return snap;
  }

  summary() {
    const ranked = this.standings();
    return {
      mode: 'rival',
      won: !!this.winner,
      winner: this.winner ? this.winner.id : 0,
      reason: this.reason,
      time: round1(this.time),
      total: this.map.count,
      settings: this.settings,
      players: ranked.map((p, i) => ({
        id: p.id,
        slot: p.slot,
        name: p.name,
        rank: i + 1,
        territory: this.territory[p.oid - 1],
        ...p.stats,
      })),
    };
  }
}

function newRivalFields() {
  return {
    credit: 0,
    prism: 0,
    checkImmune: 0,
    tailImmune: 0,
    tail: new TailPath(RIVAL.tailFirst + RIVAL.tailGap * RIVAL.capacity + 8),
    stats: { collected: 0, deposited: 0, claimed: 0, taken: 0, kills: 0, knocked: 0, stuns: 0, downs: 0, prisms: 0, revives: 0, bossHits: 0 },
  };
}
