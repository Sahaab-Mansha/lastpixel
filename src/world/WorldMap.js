// Procedural world layout: terrain, restoration order, decorations and ruins.
// The world is generated per run from a seed; it starts entirely as void and
// the terrain is what each tile turns into once restored.

import { MAP_W, MAP_H, TILE, ZONE_RADIUS } from '../config.js';
import { mulberry32, Noise2D } from '../core/Random.js';
import { TILE_VARIANTS } from '../gfx/Textures.js';

const CX = MAP_W / 2;
const CY = MAP_H / 2;
const PLAZA_R = ZONE_RADIUS / TILE + 0.6;

// Decoration "level" = the milestone that makes it appear (1=25%, 2=50%, 3=75%, 4=100%)
const DECOR_RULES = {
  grass: [
    { p: 0.07, key: ['tree_0', 'tree_1'], level: 1 },
    { p: 0.06, key: ['bush'], level: 1 },
    { p: 0.06, key: ['flowers_0', 'flowers_1', 'flowers_2'], level: 3 },
  ],
  forest: [
    { p: 0.22, key: ['pine', 'tree_0'], level: 1 },
    { p: 0.06, key: ['bush'], level: 1 },
    { p: 0.04, key: ['crystal_0'], level: 3, glow: 0x3ef6ff },
  ],
  meadow: [
    { p: 0.16, key: ['flowers_0', 'flowers_1', 'flowers_2'], level: 1 },
    { p: 0.04, key: ['tree_1'], level: 1 },
    { p: 0.07, key: ['flowers_0', 'flowers_1', 'flowers_2'], level: 3 },
  ],
  sand: [
    { p: 0.05, key: ['cactus'], level: 1 },
    { p: 0.05, key: ['rock'], level: 1 },
  ],
  rock: [
    { p: 0.1, key: ['rock'], level: 1 },
    { p: 0.06, key: ['crystal_0', 'crystal_1'], level: 3, glow: 0xff6bd5 },
  ],
  water: [{ p: 0.05, key: ['lily'], level: 1 }],
};

export class WorldMap {
  // stations: restoration points in tile coordinates (default: the centre core)
  constructor(seed = (Math.random() * 1e9) | 0, stations = [{ tx: CX, ty: CY }]) {
    this.seed = seed;
    this.stations = stations;
    this.w = MAP_W;
    this.h = MAP_H;
    this.count = MAP_W * MAP_H;
    this.terrain = new Array(this.count);
    this.variant = new Uint8Array(this.count);
    this.solid = new Uint8Array(this.count);
    this.decor = []; // { idx, x, y, key, level, glow, type }
    this.ruins = []; // { idx, x, y }
    this.debris = []; // { x, y, key }
    this.generate();
  }

  idx(tx, ty) {
    return ty * MAP_W + tx;
  }

  tileCenter(i) {
    return { x: (i % MAP_W) * TILE + TILE / 2, y: Math.floor(i / MAP_W) * TILE + TILE / 2 };
  }

  tileAt(x, y) {
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return -1;
    return this.idx(tx, ty);
  }

  generate() {
    const rand = mulberry32(this.seed);
    const elev = new Noise2D(rand, 64);
    const moist = new Noise2D(rand, 64);
    const jitter = new Noise2D(rand, 64);

    // Radial roads from the core
    const roadCount = 5 + Math.floor(rand() * 2);
    const roadOffset = rand() * Math.PI * 2;
    const roads = [];
    for (let r = 0; r < roadCount; r++) {
      const a = roadOffset + (r / roadCount) * Math.PI * 2 + (rand() - 0.5) * 0.3;
      roads.push({ dx: Math.cos(a), dy: Math.sin(a), wobble: rand() * 10 });
    }
    const maxD = Math.hypot(CX, CY);

    for (let ty = 0; ty < MAP_H; ty++) {
      for (let tx = 0; tx < MAP_W; tx++) {
        const i = this.idx(tx, ty);
        const dx = tx + 0.5 - CX;
        const dy = ty + 0.5 - CY;
        const dCenter = Math.hypot(dx, dy);
        const d = this.stationDist(tx + 0.5, ty + 0.5);
        let e = elev.fbm(tx * 0.07, ty * 0.07) + 0.18 - (dCenter / maxD) * 0.22;
        if (d < 9) e = Math.max(e, 0.5); // land around the core
        const m = moist.fbm(tx * 0.09 + 40, ty * 0.09 + 40);

        let type;
        if (e < 0.34) type = 'deep';
        else if (e < 0.41) type = 'water';
        else if (e < 0.45) type = 'sand';
        else if (e > 0.72) type = 'rock';
        else if (m > 0.56) type = 'forest';
        else if (m < 0.42) type = 'meadow';
        else type = 'grass';

        // Roads: distance from each ray, with a gentle wobble
        if (dCenter > PLAZA_R - 0.5) {
          for (const r of roads) {
            const along = dx * r.dx + dy * r.dy;
            if (along <= 0) continue;
            const perp = Math.abs(-dx * r.dy + dy * r.dx + Math.sin(along * 0.25 + r.wobble) * 1.2);
            if (perp < 0.75) {
              type = type === 'water' || type === 'deep' ? 'bridge' : 'road';
              break;
            }
          }
        }
        if (d < PLAZA_R) type = 'plaza';
        this.terrain[i] = type;
        this.variant[i] = Math.floor(rand() * TILE_VARIANTS);
      }
    }

    // Restoration order: outward from the core with organic noise
    const keys = new Float32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const tx = i % MAP_W;
      const ty = Math.floor(i / MAP_W);
      const d = this.stationDist(tx + 0.5, ty + 0.5, 1.25);
      keys[i] = d + jitter.fbm(tx * 0.15, ty * 0.15) * 14 + rand() * 1.5;
      if (this.terrain[i] === 'plaza') keys[i] = -1 + d * 0.01;
    }
    this.order = Array.from({ length: this.count }, (_, i) => i).sort((a, b) => keys[a] - keys[b]);

    // Ruins: collidable obstacles that become pillars when restored
    const used = new Uint8Array(this.count);
    const mark = (tx, ty, r) => {
      for (let y = ty - r; y <= ty + r; y++)
        for (let x = tx - r; x <= tx + r; x++) if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) used[this.idx(x, y)] = 1;
    };
    for (const s of this.stations) mark(Math.floor(s.tx), Math.floor(s.ty), Math.ceil(PLAZA_R) + 1);
    let attempts = 0;
    while (this.ruins.length < 26 && attempts++ < 2000) {
      const tx = 2 + Math.floor(rand() * (MAP_W - 4));
      const ty = 2 + Math.floor(rand() * (MAP_H - 4));
      const i = this.idx(tx, ty);
      const t = this.terrain[i];
      if (used[i] || t === 'road' || t === 'bridge' || t === 'deep' || t === 'water') continue;
      this.ruins.push({ idx: i, tx, ty, variant: Math.floor(rand() * 2), gem: Math.floor(rand() * 4) });
      this.solid[i] = 1;
      mark(tx, ty, 2);
    }

    // Decorations
    for (let i = 0; i < this.count; i++) {
      if (used[i]) continue;
      const t = this.terrain[i];
      const tx = i % MAP_W;
      const ty = Math.floor(i / MAP_W);
      const nearRoad = this.neighbourIs(tx, ty, ['road']);
      // Houses beside roads, towers on rock (structures at 50%)
      if ((t === 'grass' || t === 'meadow') && nearRoad && rand() < 0.16) {
        this.addDecor(i, `house_${Math.floor(rand() * 3)}`, 2, 0xffd85a);
        mark(tx, ty, 1);
        continue;
      }
      if (t === 'rock' && rand() < 0.04) {
        this.addDecor(i, 'tower', 2, 0x3ef6ff);
        mark(tx, ty, 2);
        continue;
      }
      // Street lamps along roads at 75%
      if (t !== 'road' && t !== 'bridge' && t !== 'plaza' && t !== 'water' && t !== 'deep' && nearRoad && rand() < 0.12) {
        this.addDecor(i, 'lamp', 3, 0xffe680);
        mark(tx, ty, 1);
        continue;
      }
      const rules = DECOR_RULES[t];
      if (!rules) continue;
      for (const rule of rules) {
        if (rand() < rule.p) {
          const key = rule.key[Math.floor(rand() * rule.key.length)];
          this.addDecor(i, key, rule.level, rule.glow);
          used[i] = 1;
          break;
        }
      }
    }

    // Debris visible in the void at the start
    for (let k = 0; k < 140; k++) {
      this.debris.push({
        x: rand() * MAP_W * TILE,
        y: rand() * MAP_H * TILE,
        key: `debris_${Math.floor(rand() * 4)}`,
        a: rand() * 0.6 + 0.3,
      });
    }
  }

  // Distance (in tiles) to the nearest restoration station
  stationDist(x, y, yScale = 1) {
    let best = Infinity;
    for (const s of this.stations) best = Math.min(best, Math.hypot(x - s.tx, (y - s.ty) * yScale));
    return best;
  }

  neighbourIs(tx, ty, types) {
    for (let y = ty - 1; y <= ty + 1; y++) {
      for (let x = tx - 1; x <= tx + 1; x++) {
        if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) continue;
        if (types.includes(this.terrain[this.idx(x, y)])) return true;
      }
    }
    return false;
  }

  addDecor(i, key, level, glow) {
    const c = this.tileCenter(i);
    this.decor.push({ idx: i, x: c.x + (Math.random() - 0.5) * 8, y: c.y + TILE / 2 - 2, key, level, glow });
  }

  isFree(x, y) {
    const i = this.tileAt(x, y);
    return i >= 0 && !this.solid[i];
  }
}
