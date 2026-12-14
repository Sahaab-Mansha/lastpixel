// Authoritative Team Up simulation (runs on the server).
// 2-4 players restore the world together at three stations, revive each other,
// and defeat the Null King boss that awakens at 75%.

import { WorldMap } from '../../world/WorldMap.js';
import { TILE, WORLD_W, WORLD_H, ZONE_RADIUS, PIXEL_COLORS, PLAYER, MILESTONES, POWERS, POWER_MAGNET_R, POWER_SPAWN_MIN, POWER_SPAWN_MAX, POWER_ORB_LIFE, DASH_DROP } from '../../config.js';
import { DT, PLAYER_HP, TEAMUP_STATIONS, newPlayerState, stepPlayer, moveCircle, avoidObstacles, round1, sanitizeSettings, roamSpot } from './shared.js';
import { homeSpot, randomPowerType } from '../../systems/HomePowers.js';

export const MATCH_TIME = 420; // default match length in seconds (host can change it)
const PIXEL_MUL = { few: 0.6, normal: 1, many: 1.5 };
// Enemy amount per setting: chaser multiplier, extra glitches, boss HP offset
const ENEMY_MUL = {
  none: { chasers: 0, glitches: 0, boss: 0 },
  few: { chasers: 0.5, glitches: -1, boss: -1 },
  normal: { chasers: 1, glitches: 0, boss: 0 },
  many: { chasers: 1.5, glitches: 1, boss: 1 },
};
const POWER_PICK_R = 26;
const PICK_R = 24;
const REVIVE_R = 46;
const REVIVE_TIME = 2;
const MAX_ENEMIES = 12;
const HAZARD_WARN = 1.35;
const HAZARD_ACTIVE = 4;
const HAZARD_FADE = 0.5;

export const ENEMY_CODES = { chaser: 0, glitch: 1, boss: 2 };
export const HAZARD_PHASES = { warn: 0, active: 1, fade: 2 };

const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const rand = (a, b) => a + Math.random() * (b - a);

export class TeamUpSim {
  constructor({ seed, players, settings, stations = TEAMUP_STATIONS }) {
    this.seed = seed;
    this.settings = this.sanitize(settings);
    this.matchTime = this.settings.time; // 0 = no time limit
    this.enemyMul = ENEMY_MUL[this.settings.enemies];
    this.stationTiles = stations;
    this.map = new WorldMap(seed, stations);
    this.stations = stations.map((s) => ({ x: s.tx * TILE, y: s.ty * TILE }));
    this.n = players.length;
    this.tick = 0;
    this.time = 0;
    this.phase = 'play'; // play | boss | won | lost
    this.score = 0;
    this.nextId = 1;
    this.events = [];
    this.pixelAdds = [];
    this.pixelRems = [];
    this.tileRestores = [];
    this.tileCorrupts = [];

    // Tiles: plaza tiles around the stations start restored (clients do the same)
    this.tile = new Uint8Array(this.map.count);
    this.pointer = 0;
    this.restored = 0;
    this.corrupted = new Set();
    const plaza = this.map.terrain.filter((t) => t === 'plaza').length;
    this.restoreNext(plaza, false);
    this.plazaCount = plaza;
    this.needed = 270 * this.n; // deposits to restore every tile (scales with team size)
    this.tilesPerPixel = Math.ceil((this.map.count - plaza) / this.needed);
    this.level = 0;

    this.players = new Map();
    players.forEach((pl, i) => {
      const st = this.stations[0];
      const a = (i / Math.max(1, this.n)) * Math.PI * 2;
      this.players.set(pl.id, this.makePlayer(pl, st.x + Math.cos(a) * 40, st.y + 50 + Math.sin(a) * 20));
    });

    this.enemies = [];
    this.pixels = new Map();
    this.pixelTarget = Math.round((70 + 25 * this.n) * PIXEL_MUL[this.settings.pixels]);
    for (let i = 0; i < this.pixelTarget; i++) this.spawnPixel();
    this.spawnTimer = 0;

    this.pending = [];
    this.hazards = [];
    this.spawnCooldown = 3;
    this.boss = null;

    // Home power-ups (spawn inside station rings)
    this.powerups = [];
    this.powerTimer = 14;
  }

  sanitize(settings) {
    return sanitizeSettings(settings, undefined, 'teamup');
  }

  makePlayer(pl, x, y) {
    return Object.assign(newPlayerState(x, y), {
      id: pl.id,
      slot: pl.slot,
      name: pl.name,
      hp: PLAYER_HP,
      colors: [],
      inputs: [],
      last: { mx: 0, my: 0, dash: false },
      ack: 0,
      depositT: 0,
      reviveT: 0,
      bossHit: false,
      stats: { collected: 0, deposited: 0, revives: 0, stuns: 0, bossHits: 0, downs: 0 },
    });
  }

  get over() {
    return this.phase === 'won' || this.phase === 'lost';
  }

  // Pixels a player can carry
  capacityOf() {
    return PLAYER.capacity;
  }

  // Weight that slows a player down (stepPlayer reads p.carried)
  loadOf(p) {
    return p.colors.length;
  }

  // Every player is down (Team Up: the team loses)
  onAllDown() {
    this.end(false, 'down');
  }

  // Where the next power-up orb appears: inside a free station ring
  powerSpot() {
    const free = this.stations.filter((s) => !this.powerups.some((u) => dist(u.x, u.y, s.x, s.y) < ZONE_RADIUS));
    return homeSpot(free[Math.floor(Math.random() * free.length)] || this.stations[0]);
  }

  // Inside any station ring (+pad): a safe zone where enemies cannot hurt you.
  inHome(x, y, pad = 0) {
    const r = ZONE_RADIUS + pad;
    return this.stations.some((s) => (s.x - x) ** 2 + (s.y - y) ** 2 < r * r);
  }

  // Is player p safe from monsters and hazards where they stand? (Open World:
  // only inside their own core)
  safeFor(p) {
    return this.inHome(p.x, p.y);
  }

  // Push an enemy that wandered into a station ring back to its edge.
  keepOutOfHome(e) {
    for (const s of this.stations) {
      const dx = e.x - s.x;
      const dy = e.y - s.y;
      const min = ZONE_RADIUS + e.r + 2;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min) continue;
      const d = Math.sqrt(d2) || 1;
      const nx = dx / d;
      const ny = dy / d;
      e.x = s.x + nx * (min + 0.5); // a hair outside, so rounding can't keep it "inside"
      e.y = s.y + ny * (min + 0.5);
      const inward = e.vx * nx + e.vy * ny;
      if (inward < 0) {
        e.vx -= inward * nx;
        e.vy -= inward * ny;
      }
      // Bounce: slide around and away from the ring for a moment (not while
      // wandering away from it already)
      if (!(e.deflectT > 0) && !e.roam) {
        const tangent = -ny * e.vx + nx * e.vy;
        const dir = Math.abs(tangent) > 1 ? Math.sign(tangent) : Math.random() < 0.5 ? -1 : 1;
        const dx = nx * 0.6 - ny * dir;
        const dy = ny * 0.6 + nx * dir;
        const l = Math.hypot(dx, dy);
        e.deflectX = dx / l;
        e.deflectY = dy / l;
        e.deflectT = rand(0.7, 1.2);
      }
    }
  }

  updatePowers() {
    this.powerTimer -= DT;
    const max = this.n >= 3 ? 2 : 1;
    if (this.powerTimer <= 0 && this.powerups.length < max) {
      this.powerTimer = rand(POWER_SPAWN_MIN, POWER_SPAWN_MAX) * (this.n >= 3 ? 0.75 : 1);
      const pt = this.powerSpot();
      const type = randomPowerType();
      this.powerups.push({ id: this.nextId++, x: Math.round(pt.x), y: Math.round(pt.y), type, life: 0 });
      this.emit('pspawn', POWERS[type].code);
    }
    for (let i = this.powerups.length - 1; i >= 0; i--) {
      const u = this.powerups[i];
      u.life = (u.life || 0) + DT;
      if (u.life >= POWER_ORB_LIFE) {
        this.powerups.splice(i, 1); // expired untouched
        continue;
      }
      for (const p of this.players.values()) {
        if (p.down || dist(p.x, p.y, u.x, u.y) > POWER_PICK_R) continue;
        p.power = POWERS[u.type].code;
        p.powerT = POWERS[u.type].dur;
        p.stats.powers = (p.stats.powers || 0) + 1;
        if (u.type === 'freeze') {
          for (const e of this.enemies) if (e.alive && e.kind !== 'boss') e.stun = Math.max(e.stun || 0, POWERS.freeze.dur);
        }
        this.powerups.splice(i, 1);
        this.emit('power', p.id, p.power, u.id);
        break;
      }
    }
  }

  get percent() {
    return this.restored / this.map.count;
  }

  get alivePlayers() {
    return [...this.players.values()].filter((p) => !p.down);
  }

  emit(...ev) {
    this.events.push(ev);
  }

  // ------------------------------------------------------------- tiles

  setTile(i, s) {
    const prev = this.tile[i];
    if (prev === s) return;
    if (prev === 1) this.restored--;
    if (s === 1) this.restored++;
    if (prev === 2) this.corrupted.delete(i);
    if (s === 2) this.corrupted.add(i);
    this.tile[i] = s;
  }

  restoreNext(n, record = true) {
    let done = 0;
    while (done < n && this.pointer < this.map.count) {
      const i = this.map.order[this.pointer++];
      if (this.tile[i] !== 0) continue;
      this.setTile(i, 1);
      if (record) this.tileRestores.push(i);
      done++;
    }
    for (const i of [...this.corrupted]) {
      if (done >= n) break;
      this.setTile(i, 1);
      this.tileRestores.push(i);
      done++;
    }
    return done;
  }

  tilesNear(x, y, r, state) {
    const out = [];
    const tx0 = Math.max(0, Math.floor((x - r) / TILE));
    const ty0 = Math.max(0, Math.floor((y - r) / TILE));
    const tx1 = Math.min(this.map.w - 1, Math.floor((x + r) / TILE));
    const ty1 = Math.min(this.map.h - 1, Math.floor((y + r) / TILE));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const i = ty * this.map.w + tx;
        if (this.tile[i] !== state) continue;
        if (dist(tx * TILE + TILE / 2, ty * TILE + TILE / 2, x, y) <= r) out.push(i);
      }
    }
    return out;
  }

  corruptAround(x, y, r, max) {
    const hits = this.tilesNear(x, y, r, 1).filter((i) => this.map.terrain[i] !== 'plaza');
    hits.sort(() => Math.random() - 0.5);
    const list = hits.slice(0, max);
    list.forEach((i) => {
      this.setTile(i, 2);
      this.tileCorrupts.push(i);
    });
    return list.length;
  }

  // ------------------------------------------------------------ pixels

  nearestStationDist(x, y) {
    let best = Infinity;
    for (const s of this.stations) best = Math.min(best, dist(x, y, s.x, s.y));
    return best;
  }

  spawnPixel(x, y, color) {
    if (x === undefined) {
      const target = 240 + this.percent * 480 + (Math.random() - 0.5) * 500;
      let best = null;
      let bestScore = -Infinity;
      for (let k = 0; k < 8; k++) {
        const px = rand(40, WORLD_W - 40);
        const py = rand(40, WORLD_H - 40);
        if (!this.map.isFree(px, py)) continue;
        const ds = this.nearestStationDist(px, py);
        if (ds < ZONE_RADIUS + 40) continue;
        let score = -Math.abs(ds - target) / 100 + Math.random() * 0.8;
        for (const e of this.enemies) {
          const de = dist(px, py, e.x, e.y);
          if (de < 260) score += this.percent * 2 * (1 - de / 260);
        }
        if (score > bestScore) {
          bestScore = score;
          best = { x: px, y: py };
        }
      }
      if (!best) return;
      x = best.x;
      y = best.y;
    }
    const c = color ?? Math.floor(Math.random() * PIXEL_COLORS.length);
    const id = this.nextId++;
    this.pixels.set(id, { id, x, y, c, lock: color !== undefined ? 0.6 : 0 });
    this.pixelAdds.push([id, Math.round(x), Math.round(y), c]);
  }

  scatterPixels(x, y, colors) {
    for (const c of colors) {
      const a = Math.random() * Math.PI * 2;
      const r = 30 + Math.random() * 45;
      const px = Math.min(WORLD_W - 20, Math.max(20, x + Math.cos(a) * r));
      const py = Math.min(WORLD_H - 20, Math.max(20, y + Math.sin(a) * r));
      this.spawnPixel(px, py, c);
    }
  }

  // ----------------------------------------------------------- players

  addInput(id, msg) {
    const p = this.players.get(id);
    if (!p || p.inputs.length > 8) return;
    const clamp = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
    p.inputs.push({ seq: msg.seq | 0, mx: clamp(msg.mx), my: clamp(msg.my), dash: !!msg.dash });
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.scatterPixels(p.x, p.y, p.colors);
    this.players.delete(id);
    this.emit('left', id);
    if (this.players.size && this.alivePlayers.length === 0) this.onAllDown();
  }

  hurt(p, fromX, fromY, enemy) {
    if (p.power === POWERS.shield.code) {
      // The shield absorbs the whole hit
      p.power = 0;
      p.powerT = 0;
      p.invuln = 1.2;
      if (enemy && enemy.kind === 'chaser') {
        enemy.retreat = Math.max(enemy.retreat, 2);
        enemy.chaseT = 0;
      }
      this.emit('shield', p.id);
      return;
    }
    p.hp--;
    p.invuln = PLAYER.invuln;
    let ax = p.x - fromX;
    let ay = p.y - fromY;
    const l = Math.hypot(ax, ay) || 1;
    p.vx = (ax / l) * 420;
    p.vy = (ay / l) * 420;
    p.knockT = 0.22;
    p.dashT = 0;
    this.emit('hit', p.id);
    if (enemy && enemy.kind === 'chaser' && p.colors.length) {
      const taken = p.colors.splice(Math.max(0, p.colors.length - 5));
      enemy.stolen.push(...taken);
      enemy.retreat = 1.6;
      this.emit('steal', p.id, taken.length);
    }
    for (const e of this.enemies) {
      if (e.kind === 'chaser') {
        e.retreat = Math.max(e.retreat, 2.2);
        e.chaseT = 0;
      }
    }
    if (p.hp <= 0) {
      p.down = true;
      p.reviveT = 0;
      p.stats.downs++;
      this.scatterPixels(p.x, p.y, p.colors);
      p.colors = [];
      this.emit('down', p.id);
      if (this.alivePlayers.length === 0) this.onAllDown();
    }
    p.carried = p.colors.length;
  }

  updatePlayers() {
    for (const p of this.players.values()) {
      // Each input is one fixed client step; at most 2 per tick to absorb jitter
      // without letting a client run faster than real time for long.
      // Missing input (lag spike / hidden tab): keep the last direction briefly, then stop.
      p.idle = p.inputs.length ? 0 : (p.idle || 0) + 1;
      const fallback = p.idle > 3 ? { mx: 0, my: 0 } : p.last;
      const queue = p.inputs.length ? p.inputs.splice(0, Math.min(p.inputs.length, 2)) : [{ ...fallback, dash: false, seq: p.ack }];
      for (const inp of queue) {
        p.carried = this.loadOf(p);
        if (stepPlayer(p, inp, DT, this.map)) {
          p.bossHit = false;
          this.dropOnDash(p);
        }
        p.last = inp;
        p.ack = inp.seq;
      }
    }
  }

  // A dash shakes a few carried pixels loose behind the player.
  dropOnDash(p) {
    if (p.power === POWERS.feather.code || !p.colors.length) return;
    const list = p.colors.splice(Math.max(0, p.colors.length - DASH_DROP));
    p.carried = p.colors.length;
    const fl = Math.hypot(p.fx, p.fy) || 1;
    for (const c of list) {
      const a = Math.atan2(-p.fy / fl, -p.fx / fl) + (Math.random() - 0.5) * 1.6;
      const r = 26 + Math.random() * 30;
      const x = Math.min(WORLD_W - 20, Math.max(20, p.x + Math.cos(a) * r));
      const y = Math.min(WORLD_H - 20, Math.max(20, p.y + Math.sin(a) * r));
      this.spawnPixel(x, y, c);
    }
  }

  updatePickups() {
    for (const p of this.players.values()) {
      if (p.down) continue;
      // Magnet power: pixels in a wide radius fly straight to the player
      const r = p.power === POWERS.magnet.code ? POWER_MAGNET_R * 0.8 : PICK_R;
      for (const px of this.pixels.values()) {
        if (px.lock > 0) {
          px.lock -= DT;
          continue;
        }
        if (Math.abs(px.x - p.x) > r || Math.abs(px.y - p.y) > r) continue;
        if (dist(px.x, px.y, p.x, p.y) > r) continue;
        if (p.colors.length >= this.capacityOf(p)) break;
        p.colors.push(px.c);
        p.stats.collected++;
        this.score += 10;
        this.pixels.delete(px.id);
        this.pixelRems.push(px.id);
        this.emit('pick', p.id, px.id);
      }
      p.carried = p.colors.length;
    }
    this.spawnTimer -= DT;
    if (this.pixels.size < this.pixelTarget && this.spawnTimer <= 0) {
      this.spawnTimer = 0.3;
      this.spawnPixel();
    }
  }

  updateDeposits() {
    for (const p of this.players.values()) {
      if (p.down || !p.colors.length) continue;
      const si = this.stations.findIndex((s) => dist(s.x, s.y, p.x, p.y) < ZONE_RADIUS);
      if (si < 0) continue;
      p.depositT -= DT;
      if (p.depositT > 0) continue;
      p.depositT = 0.065;
      const c = p.colors.pop();
      p.carried = p.colors.length;
      p.stats.deposited++;
      this.score += 50;
      this.restoreNext(this.tilesPerPixel);
      this.emit('dep', p.id, si, c);
    }
  }

  updateRepairAndRevive() {
    const alive = this.alivePlayers;
    for (const p of alive) {
      if (!this.corrupted.size) break;
      const near = this.tilesNear(p.x, p.y, 44, 2);
      near.forEach((i) => {
        this.setTile(i, 1);
        this.tileRestores.push(i);
      });
      if (near.length) this.score += 15 * near.length;
    }
    for (const d of this.players.values()) {
      if (!d.down) continue;
      const helpers = alive.filter((a) => dist(a.x, a.y, d.x, d.y) < REVIVE_R);
      if (helpers.length) d.reviveT += DT * (1 + (helpers.length - 1) * 0.5);
      else d.reviveT = Math.max(0, d.reviveT - DT * 0.5);
      if (d.reviveT >= REVIVE_TIME) {
        d.down = false;
        d.hp = 2;
        d.invuln = 2.5;
        d.reviveT = 0;
        helpers.forEach((h) => h.stats.revives++);
        this.score += 200;
        this.emit('revive', d.id, helpers[0]?.id ?? 0);
      }
    }
  }

  // ----------------------------------------------------------- enemies

  get speedFactor() {
    return 1 + this.percent * 0.3 + Math.min(0.15, this.time / 1200);
  }

  // Nearest standing player, preferring ones outside the safe homes.
  nearestAlive(x, y) {
    let best = null;
    let bd = Infinity;
    for (const p of this.players.values()) {
      if (p.down) continue;
      const d = dist(x, y, p.x, p.y) + (this.safeFor(p) ? 100000 : 0);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  spawnPoint(minDist = 480) {
    let best = null;
    let bestD = -1;
    for (let k = 0; k < 16; k++) {
      const x = rand(60, WORLD_W - 60);
      const y = rand(60, WORLD_H - 60);
      if (!this.map.isFree(x, y)) continue;
      let d = Infinity;
      for (const p of this.players.values()) d = Math.min(d, dist(x, y, p.x, p.y));
      if (d > minDist) return { x, y };
      if (d > bestD) {
        bestD = d;
        best = { x, y };
      }
    }
    return best || { x: 60, y: 60 };
  }

  makeEnemy(kind, x, y) {
    const e = { id: this.nextId++, kind, x, y, vx: 0, vy: 0, stun: 0, spawnT: 0.6, alive: true, retreat: 0, rest: 0, chaseT: 0, stolen: [] };
    if (kind === 'chaser') Object.assign(e, { r: 10, speed: 104 });
    if (kind === 'glitch') Object.assign(e, { r: 10, speed: 118, dirT: 0, blinkT: rand(3, 6), corruptT: rand(5, 7), charging: 0 });
    if (kind === 'boss') {
      const hp = Math.max(2, 3 + this.n + this.enemyMul.boss);
      Object.assign(e, { r: 30, speed: 40, hp, maxHp: hp, state: 'move', stateT: 0, slamT: 6, hazardT: 4, summonT: 16, spawnT: 1.5 });
    }
    this.enemies.push(e);
    return e;
  }

  queueEnemy(kind, delay = 1.4) {
    const pt = kind === 'boss' ? this.spawnPoint(420) : this.spawnPoint();
    this.pending.push({ kind, x: pt.x, y: pt.y, t: delay });
    this.emit('warn', ENEMY_CODES[kind], Math.round(pt.x), Math.round(pt.y));
  }

  director() {
    const pct = this.percent;
    const n = this.n;
    const count = (k) => this.enemies.filter((e) => e.kind === k && e.alive).length + this.pending.filter((p) => p.kind === k).length;
    const mul = this.enemyMul;
    if (mul.chasers === 0) return; // "no enemies" setting
    const baseChasers = Math.min(2 + n, Math.max(1, n - 1) + Math.floor(pct * 3.5));
    const wantChasers = Math.max(1, Math.round(baseChasers * mul.chasers));
    const baseGlitches = (pct > 0.08 ? 1 : 0) + (pct > 0.4 ? 1 : 0) + (n >= 3 && pct > 0.25 ? 1 : 0);
    const wantGlitches = Math.max(pct > 0.08 ? 1 : 0, baseGlitches + (pct > 0.08 ? mul.glitches : 0));
    this.spawnCooldown -= DT;
    if (this.spawnCooldown > 0 || this.enemies.length + this.pending.length >= MAX_ENEMIES) return;
    if (count('chaser') < wantChasers) {
      this.queueEnemy('chaser');
      this.spawnCooldown = 2;
    } else if (count('glitch') < wantGlitches) {
      this.queueEnemy('glitch');
      this.spawnCooldown = 2;
    }
  }

  steer(e, dx, dy, speed, accel) {
    const l = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, accel * DT);
    e.vx += ((dx / l) * speed - e.vx) * k;
    e.vy += ((dy / l) * speed - e.vy) * k;
  }

  separate(e, d0) {
    for (const o of this.enemies) {
      if (o === e || !o.alive) continue;
      const dx = e.x - o.x;
      const dy = e.y - o.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > 0.01 && d2 < d0 * d0) {
        const d = Math.sqrt(d2);
        e.vx += (dx / d) * (d0 - d) * 2;
        e.vy += (dy / d) * (d0 - d) * 2;
      }
    }
  }

  // The home (station) a safe player is in, for roamAway
  homeOf(p) {
    let best = this.stations[0];
    for (const s of this.stations) if (dist(p.x, p.y, s.x, s.y) < dist(p.x, p.y, best.x, best.y)) best = s;
    return best;
  }

  // Head for a random open spot well away from the target's home, picking a
  // new one on arrival or every 6 s.
  roamAway(e, target) {
    const home = this.homeOf(target);
    // Stuck between the home's edge and a wall: try another direction
    e.roamCheckT = (e.roamCheckT ?? 1) - DT;
    let stuck = false;
    if (e.roamCheckT <= 0) {
      stuck = e.roamFrom && Math.hypot(e.x - e.roamFrom.x, e.y - e.roamFrom.y) < 20;
      e.roamFrom = { x: e.x, y: e.y };
      e.roamCheckT = 1;
    }
    if (stuck || !e.roam || e.roamT <= 0 || Math.hypot(e.roam.x - e.x, e.roam.y - e.y) < 30) {
      e.roam = roamSpot(e.x, e.y, home, this.map, WORLD_W, WORLD_H, stuck);
      e.roamT = 6;
    }
    e.roamT -= DT;
    if (e.roam) this.steer(e, e.roam.x - e.x, e.roam.y - e.y, e.speed * this.speedFactor * 0.6, 3);
  }

  thinkChaser(e, target) {
    const speed = e.speed * this.speedFactor;
    if (!target || !this.safeFor(target)) e.roam = e.roamFrom = null;
    if (e.rest > 0) {
      e.rest -= DT;
      this.steer(e, e.vx || 1, e.vy, speed * 0.25, 3);
    } else if (e.retreat > 0) {
      e.retreat -= DT;
      this.steer(e, e.x - target.x, e.y - target.y, speed * 0.9, 5);
    } else if (this.safeFor(target)) {
      // Target hiding at home: wander off instead of camping at the door
      this.roamAway(e, target);
    } else if (target.invuln > 0) {
      const d = dist(e.x, e.y, target.x, target.y);
      if (d < 150) this.steer(e, e.x - target.x, e.y - target.y, speed * 0.6, 4);
      else this.steer(e, -(target.y - e.y) + (e.x - target.x) * 0.15, target.x - e.x + (e.y - target.y) * 0.15, speed * 0.4, 2);
    } else {
      this.steer(e, target.x + target.vx * 0.35 - e.x, target.y + target.vy * 0.35 - e.y, speed, 3.2 + this.level * 0.4);
      e.chaseT += DT;
      if (e.chaseT > rand(7, 9)) {
        e.chaseT = 0;
        e.rest = 1.8;
      }
    }
    this.separate(e, 46);
  }

  thinkGlitch(e, target) {
    const speed = e.speed * this.speedFactor;
    e.dirT -= DT;
    if (e.dirT <= 0) {
      e.dirT = rand(0.25, 1.05);
      const r = Math.random();
      let a;
      if (r < 0.3) a = Math.atan2(target.y - e.y, target.x - e.x);
      else if (r < 0.55) {
        const s = this.stations[Math.floor(Math.random() * this.stations.length)];
        a = Math.atan2(s.y - e.y, s.x - e.x) + (Math.random() - 0.5) * 1.5;
      } else a = Math.random() * Math.PI * 2;
      const m = rand(0.4, 1.5);
      e.vx = Math.cos(a) * speed * m;
      e.vy = Math.sin(a) * speed * m;
    }
    e.blinkT -= DT;
    if (e.blinkT <= 0) {
      e.blinkT = rand(3, 6.5);
      for (let k = 0; k < 10; k++) {
        const a = Math.random() * Math.PI * 2;
        const d = rand(90, 250);
        const x = Math.min(WORLD_W - 30, Math.max(30, e.x + Math.cos(a) * d));
        const y = Math.min(WORLD_H - 30, Math.max(30, e.y + Math.sin(a) * d));
        if (!this.map.isFree(x, y)) continue;
        if (k < 7 && this.tile[this.map.tileAt(x, y)] !== 1) continue;
        this.emit('blink', e.id, Math.round(e.x), Math.round(e.y), Math.round(x), Math.round(y));
        e.x = x;
        e.y = y;
        break;
      }
    }
    e.corruptT -= DT;
    if (e.corruptT <= 0 && e.charging <= 0) e.charging = 0.7;
    if (e.charging > 0) {
      e.charging -= DT;
      e.vx *= 0.85;
      e.vy *= 0.85;
      if (e.charging <= 0) {
        e.corruptT = rand(6.5, 9) / (1 + this.percent * 0.6);
        const hit = this.corruptAround(e.x, e.y, 74, 6 + this.level);
        if (hit) this.emit('corrupt', e.id, hit);
      }
    }
  }

  addHazard(x, y, r, phase = 'warn', dur = HAZARD_ACTIVE) {
    x = Math.min(WORLD_W - r * 0.5, Math.max(r * 0.5, x));
    y = Math.min(WORLD_H - r * 0.5, Math.max(r * 0.5, y));
    this.hazards.push({ id: this.nextId++, x, y, r, t: 0, phase, dur });
  }

  thinkBoss(e, target) {
    e.stateT -= DT;
    if (e.state === 'move') {
      if (this.safeFor(target)) {
        // Circle the station at a distance instead of pressing on its ring
        const dx = e.x - target.x;
        const dy = e.y - target.y;
        const d = Math.hypot(dx, dy) || 1;
        const k = (ZONE_RADIUS + 140 - d) / 60;
        this.steer(e, -dy / d + (dx / d) * k, dx / d + (dy / d) * k, e.speed * this.speedFactor, 1.5);
      } else this.steer(e, target.x - e.x, target.y - e.y, e.speed * this.speedFactor, 1.5);
      e.hazardT -= DT;
      if (e.hazardT <= 0) {
        e.hazardT = rand(5, 6.5);
        const alive = this.alivePlayers.filter((p) => !this.safeFor(p)).sort(() => Math.random() - 0.5).slice(0, this.n >= 3 ? 2 : 1);
        alive.forEach((p) => {
          const hx = p.x + p.vx * 0.7;
          const hy = p.y + p.vy * 0.7;
          if (!this.inHome(hx, hy, 40)) this.addHazard(hx, hy, 64);
        });
      }
      e.summonT -= DT;
      if (e.summonT <= 0) {
        e.summonT = 18;
        const chasers = this.enemies.filter((x) => x.kind === 'chaser' && x.alive).length;
        for (let i = 0; i < 1 && chasers + i < 2 + this.n && this.enemies.length < MAX_ENEMIES; i++) {
          this.makeEnemy('chaser', e.x + rand(-60, 60), e.y + rand(-60, 60));
        }
        this.emit('summon', e.id);
      }
      e.slamT -= DT;
      if (e.slamT <= 0) {
        e.state = 'charge';
        e.stateT = 1.3;
        this.emit('charge', e.id);
      }
    } else if (e.state === 'charge') {
      e.vx *= 0.8;
      e.vy *= 0.8;
      if (e.stateT <= 0) {
        this.addHazard(e.x, e.y, 120, 'active', 1);
        this.emit('slam', e.id);
        e.state = 'exposed';
        e.stateT = 4;
      }
    } else if (e.state === 'exposed') {
      e.vx = 0;
      e.vy = 0;
      if (e.stateT <= 0) {
        e.state = 'move';
        e.slamT = rand(8, 10);
      }
    }
    this.separate(e, 70);
  }

  updateEnemies() {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      p.t -= DT;
      if (p.t <= 0) {
        this.pending.splice(i, 1);
        const e = this.makeEnemy(p.kind, p.x, p.y);
        if (p.kind === 'boss') {
          this.boss = e;
          this.emit('boss', e.id);
        }
      }
    }
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (e.spawnT > 0) {
        e.spawnT -= DT;
        continue;
      }
      if (e.stun > 0) {
        e.stun -= DT;
        e.vx = 0;
        e.vy = 0;
        continue;
      }
      const target = this.nearestAlive(e.x, e.y);
      if (!target) continue;
      if (e.kind === 'chaser') this.thinkChaser(e, target);
      else if (e.kind === 'glitch') this.thinkGlitch(e, target);
      else this.thinkBoss(e, target);
      if (e.kind !== 'boss' || e.state === 'move') {
        avoidObstacles(e, e.hit, DT, e.speed * this.speedFactor);
        if (e.deflectT > 0) {
          e.deflectT -= DT;
          const s = Math.max(Math.hypot(e.vx, e.vy), e.speed * this.speedFactor * 0.8);
          e.vx = e.deflectX * s;
          e.vy = e.deflectY * s;
        }
      }
      e.hit = moveCircle(e, DT, this.map, e.r);
      this.keepOutOfHome(e);
    }

    // Player / enemy contact
    for (const p of this.players.values()) {
      if (p.down) continue;
      for (const e of this.enemies) {
        if (!e.alive || e.spawnT > 0) continue;
        if (dist(p.x, p.y, e.x, e.y) > e.r + PLAYER.radius - 2) continue;
        if (e.kind === 'boss') {
          if (p.dashT > 0 && e.state === 'exposed' && !p.bossHit) {
            p.bossHit = true;
            e.hp--;
            p.stats.bossHits++;
            this.score += 300;
            this.emit('bosshit', p.id, e.hp);
            if (e.hp <= 0) {
              e.alive = false;
              this.end(true, 'boss');
              return;
            }
          } else if (e.state !== 'exposed' && p.invuln <= 0 && p.dashT <= 0 && !this.safeFor(p)) this.hurt(p, e.x, e.y, e);
          continue;
        }
        if (p.dashT > 0 && e.stun <= 0) {
          e.stun = 2.6;
          p.stats.stuns++;
          this.score += 25;
          this.emit('stun', e.id, p.id);
          if (e.stolen.length) {
            this.scatterPixels(e.x, e.y, e.stolen);
            e.stolen = [];
          }
        } else if (e.stun <= 0 && p.invuln <= 0 && p.dashT <= 0 && !this.safeFor(p)) this.hurt(p, e.x, e.y, e);
      }
    }
    this.enemies = this.enemies.filter((e) => e.alive);
  }

  updateHazards() {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      h.t += DT;
      if (h.phase === 'warn' && h.t >= HAZARD_WARN) {
        h.phase = 'active';
        h.t = 0;
        this.emit('erupt', h.id);
      } else if (h.phase === 'active' && h.t >= h.dur) {
        h.phase = 'fade';
        h.t = 0;
      } else if (h.phase === 'fade' && h.t >= HAZARD_FADE) {
        this.hazards.splice(i, 1);
        continue;
      }
      if (h.phase !== 'active') continue;
      for (const p of this.players.values()) {
        if (!p.down && p.invuln <= 0 && p.dashT <= 0 && dist(p.x, p.y, h.x, h.y) < h.r - 6 && !this.safeFor(p)) this.hurt(p, h.x, h.y, null);
      }
    }
  }

  // ------------------------------------------------------------- match

  checkMilestones() {
    let lvl = this.level;
    while (lvl < 3 && this.percent >= MILESTONES[lvl]) lvl++;
    if (lvl > this.level) {
      for (let l = this.level + 1; l <= lvl; l++) {
        this.emit('milestone', l);
        // Milestones heal everyone by one
        for (const p of this.players.values()) if (!p.down) p.hp = Math.min(PLAYER_HP, p.hp + 1);
        this.score += 500;
      }
      this.level = lvl;
      if (lvl >= 3 && this.phase === 'play' && this.enemyMul.chasers > 0) {
        this.phase = 'boss';
        this.queueEnemy('boss', 2.5);
      }
    }
  }

  end(won, reason) {
    if (this.phase === 'won' || this.phase === 'lost') return;
    this.phase = won ? 'won' : 'lost';
    this.reason = reason;
    if (won) this.score += 3000 + Math.max(0, Math.round((this.matchTime || 600) - this.time)) * 10;
    this.emit('end', won ? 1 : 0, reason);
  }

  step() {
    if (this.phase === 'won' || this.phase === 'lost') return;
    this.tick++;
    this.time += DT;
    this.updatePlayers();
    this.updatePickups();
    this.updateDeposits();
    this.updateRepairAndRevive();
    this.updatePowers();
    this.updateEnemies();
    if (this.phase === 'won') return;
    this.updateHazards();
    this.director();
    this.checkMilestones();
    // Restoring every tile also wins (the only way with "no enemies": no boss)
    if (this.restored >= this.map.count) this.end(true, 'restored');
    else if (this.matchTime > 0 && this.time >= this.matchTime) this.end(false, 'time');
  }

  // ----------------------------------------------------------- network

  // Compact state for the clients; deltas are flushed after each snapshot.
  snapshot() {
    const snap = {
      t: 's',
      k: this.tick,
      tm: round1(this.time),
      ph: this.phase,
      sc: this.score,
      rc: this.restored,
      p: [...this.players.values()].map((p) => [
        p.id,
        round1(p.x),
        round1(p.y),
        round1(p.vx),
        round1(p.vy),
        round1(p.fx),
        round1(p.fy),
        Math.round(p.dashT * 1000),
        Math.round(p.dashCd * 1000),
        Math.round(p.knockT * 1000),
        Math.round(p.invuln * 1000),
        p.hp,
        p.down ? 1 : 0,
        p.colors.join(''),
        Math.round((p.reviveT / REVIVE_TIME) * 100),
        p.ack,
        p.power,
        Math.round(p.powerT * 1000),
      ]),
      e: this.enemies.map((e) => [
        e.id,
        ENEMY_CODES[e.kind],
        Math.round(e.x),
        Math.round(e.y),
        Math.round(e.vx),
        (e.spawnT > 0 ? 1 : 0) | (e.stun > 0 ? 2 : 0) | (e.rest > 0 ? 4 : 0) | (e.charging > 0 || e.state === 'charge' ? 8 : 0) | (e.state === 'exposed' ? 16 : 0),
        e.kind === 'boss' ? e.hp : e.stolen.length,
        e.kind === 'boss' ? e.maxHp : 0,
      ]),
      h: this.hazards.map((h) => [h.id, Math.round(h.x), Math.round(h.y), h.r, HAZARD_PHASES[h.phase], round1(h.t), h.dur]),
      pu: this.powerups.map((u) => [u.id, u.x, u.y, POWERS[u.type].code]),
      pa: this.pixelAdds,
      pr: this.pixelRems,
      ta: this.tileRestores,
      tc: this.tileCorrupts,
      ev: this.events,
    };
    this.pixelAdds = [];
    this.pixelRems = [];
    this.tileRestores = [];
    this.tileCorrupts = [];
    this.events = [];
    return snap;
  }

  summary() {
    return {
      won: this.phase === 'won',
      reason: this.reason,
      time: round1(this.time),
      score: this.score,
      percent: this.percent,
      settings: this.settings,
      players: [...this.players.values()].map((p) => ({ id: p.id, slot: p.slot, name: p.name, ...p.stats })),
    };
  }
}
