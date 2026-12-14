// Difficulty curve and enemy spawning. New enemies arrive at reconstruction
// thresholds (with a telegraphed warning) and everyone speeds up over time.

import Phaser from 'phaser';
import { WORLD_W, WORLD_H, DEPTH } from '../config.js';
import { Chaser } from '../entities/enemies/Chaser.js';
import { Glitch } from '../entities/enemies/Glitch.js';
import { Destroyer } from '../entities/enemies/Destroyer.js';

// Enemy rosters by reconstruction percentage, one per "Enemies" setting.
const NORMAL = [
  { at: 0.0, kind: 'chaser', delay: 2.5 },
  { at: 0.1, kind: 'glitch' },
  { at: 0.22, kind: 'chaser' },
  { at: 0.35, kind: 'glitch' },
  { at: 0.5, kind: 'destroyer' },
  { at: 0.55, kind: 'chaser' },
  { at: 0.7, kind: 'glitch' },
  { at: 0.78, kind: 'chaser' },
  { at: 0.88, kind: 'destroyer' },
];

const SCHEDULES = {
  none: [],
  few: [
    { at: 0.0, kind: 'chaser', delay: 4 },
    { at: 0.2, kind: 'glitch' },
    { at: 0.5, kind: 'destroyer' },
    { at: 0.65, kind: 'chaser' },
  ],
  normal: NORMAL,
  many: [
    ...NORMAL,
    { at: 0.08, kind: 'chaser' },
    { at: 0.3, kind: 'glitch' },
    { at: 0.62, kind: 'chaser' },
    { at: 0.72, kind: 'destroyer' },
  ].sort((a, b) => a.at - b.at),
};

const CLASSES = { chaser: Chaser, glitch: Glitch, destroyer: Destroyer };

export class EnemyDirector {
  constructor(scene, hooks, roster = 'normal') {
    this.scene = scene;
    this.schedule = SCHEDULES[roster] || NORMAL;
    this.hooks = hooks; // { onWarn(kind,x,y), onSpawn(enemy) }
    this.enemies = [];
    this.next = 0;
    this.pending = [];
    this.difficulty = { speedFactor: 1, corruptRate: 1, hazardRate: 1, level: 0 };
    this.marker = scene.add.graphics().setDepth(DEPTH.hazard + 1);
  }

  updateDifficulty(progress, time, level) {
    const d = this.difficulty;
    d.level = level;
    // Speeds up with progress and (gently) with time survived
    d.speedFactor = 1 + progress * 0.32 + Math.min(0.15, time / 1200);
    d.corruptRate = 1 + progress * 0.6;
    d.hazardRate = 1 + Math.max(0, progress - 0.5) * 0.9;
  }

  spawnPoint(player) {
    let best = null;
    let bestD = -1;
    for (let k = 0; k < 14; k++) {
      // Prefer the outer ring of the world, away from the player
      const edge = Math.random() < 0.7;
      const x = edge ? (Math.random() < 0.5 ? 60 + Math.random() * 300 : WORLD_W - 60 - Math.random() * 300) : 60 + Math.random() * (WORLD_W - 120);
      const y = 60 + Math.random() * (WORLD_H - 120);
      const d = Phaser.Math.Distance.Between(x, y, player.x, player.y);
      if (d > 520) return { x, y };
      if (d > bestD) {
        bestD = d;
        best = { x, y };
      }
    }
    return best;
  }

  update(dt, progress, player, ctx) {
    while (this.next < this.schedule.length && progress >= this.schedule[this.next].at) {
      const s = this.schedule[this.next++];
      const pt = this.spawnPoint(player);
      this.pending.push({ kind: s.kind, x: pt.x, y: pt.y, t: 1.4 + (s.delay || 0), warned: false });
    }

    const g = this.marker;
    g.clear();
    for (let n = this.pending.length - 1; n >= 0; n--) {
      const p = this.pending[n];
      p.t -= dt;
      if (p.t <= 1.4 && !p.warned) {
        p.warned = true;
        this.hooks.onWarn(p.kind, p.x, p.y);
      }
      if (p.warned) {
        const k = 1 - Math.max(0, p.t) / 1.4;
        const col = p.kind === 'chaser' ? 0xff3355 : p.kind === 'glitch' ? 0xb04bff : 0xff2a6d;
        g.lineStyle(2, col, Math.floor(p.t * 10) % 2 ? 0.9 : 0.3);
        g.strokeCircle(p.x, p.y, 40 - k * 26);
        g.fillStyle(col, 0.3 * k);
        g.fillCircle(p.x, p.y, 14);
      }
      if (p.t <= 0) {
        this.pending.splice(n, 1);
        const e = new CLASSES[p.kind](this.scene, p.x, p.y);
        this.enemies.push(e);
        this.hooks.onSpawn(e);
      }
    }

    for (const e of this.enemies) e.update(dt, ctx);
  }

  get dangers() {
    return this.enemies.filter((e) => e.alive);
  }

  purifyAll(burst, stagger = 160) {
    this.pending = [];
    this.marker.clear();
    this.enemies.forEach((e, i) => this.scene.time.delayedCall(i * stagger, () => e.purify(burst)));
  }

  destroy() {
    this.enemies.forEach((e) => e.alive && e.destroy());
    this.enemies = [];
    this.marker.destroy();
  }
}
