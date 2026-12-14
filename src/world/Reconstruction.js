// World reconstruction: owns tile state (void / restored / corrupted), draws the
// restored world into a single render texture and animates every change.

import Phaser from 'phaser';
import { TILE, MAP_W, WORLD_W, WORLD_H, DEPTH, DEPOSITS_FOR_FULL, MILESTONES } from '../config.js';
import { bus, EV } from '../core/Events.js';

export const VOID = 0;
export const RESTORED = 1;
export const CORRUPTED = 2;

export class Reconstruction {
  constructor(scene, map, decorations) {
    this.scene = scene;
    this.map = map;
    this.decorations = decorations;
    this.state = new Uint8Array(map.count);
    this.restoredCount = 0;
    this.corrupted = new Set();
    this.pointer = 0;
    this.level = 0; // highest milestone reached (0..4)
    this.queue = []; // tiles waiting to animate in
    this.pool = [];
    this.tilesPerPixel = Math.ceil(map.count / DEPOSITS_FOR_FULL);

    // Void backdrop + debris of the destroyed world
    this.bg = scene.add
      .tileSprite(0, 0, WORLD_W, WORLD_H, 'void')
      .setOrigin(0)
      .setDepth(DEPTH.background);
    this.debris = map.debris.map((d) =>
      scene.add.image(d.x, d.y, d.key).setAlpha(d.a).setDepth(DEPTH.debris)
    );

    this.rt = scene.add.renderTexture(0, 0, WORLD_W, WORLD_H).setOrigin(0).setDepth(DEPTH.tiles);

    // Faint neon boundary of the world
    const edge = scene.add.graphics().setDepth(DEPTH.zone);
    edge.lineStyle(6, 0x3ef6ff, 0.08).strokeRect(-3, -3, WORLD_W + 6, WORLD_H + 6);
    edge.lineStyle(2, 0x3ef6ff, 0.35).strokeRect(-1, -1, WORLD_W + 2, WORLD_H + 2);

    this.sparkle = scene.add
      .particles(0, 0, 'dot', {
        lifespan: { min: 400, max: 900 },
        speed: { min: 10, max: 60 },
        scale: { start: 1, end: 0 },
        alpha: { start: 1, end: 0 },
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.fx);
  }

  get percent() {
    return this.restoredCount / this.map.count;
  }

  tileKey(i) {
    return `tile_${this.map.terrain[i]}_${this.map.variant[i]}`;
  }

  // ------------------------------------------------------------ state changes

  setState(i, s) {
    const prev = this.state[i];
    if (prev === s) return;
    if (prev === RESTORED) this.restoredCount--;
    if (s === RESTORED) this.restoredCount++;
    if (prev === CORRUPTED) this.corrupted.delete(i);
    if (s === CORRUPTED) this.corrupted.add(i);
    this.state[i] = s;
    bus.emit(EV.TILE, i, s);
  }

  // Restore the next `n` tiles in restoration order (deposits use this).
  restoreNext(n, animate = true) {
    let done = 0;
    while (done < n && this.pointer < this.map.count) {
      const i = this.map.order[this.pointer++];
      if (this.state[i] !== VOID) continue;
      this.restoreTile(i, animate);
      done++;
    }
    // Every void tile is restored: heal corruption instead.
    if (done < n && this.corrupted.size) {
      for (const i of Array.from(this.corrupted)) {
        if (done >= n) break;
        this.restoreTile(i, animate);
        done++;
      }
    }
    this.checkMilestones();
    return done;
  }

  restoreTile(i, animate = true) {
    this.setState(i, RESTORED);
    if (animate) this.queue.push(i);
    else this.drawTile(i);
  }

  drawTile(i) {
    const x = (i % MAP_W) * TILE;
    const y = Math.floor(i / MAP_W) * TILE;
    if (this.state[i] === CORRUPTED) {
      this.rt.drawFrame(`tile_corrupt_${this.map.variant[i]}`, undefined, x, y);
    } else if (this.state[i] === RESTORED) {
      this.rt.drawFrame(this.tileKey(i), undefined, x, y);
    }
    this.decorations.onTileState(i, this.state[i], this.level);
  }

  // Multiplayer: apply tile changes decided by the server.
  applyRestored(list) {
    for (const i of list) if (this.state[i] !== RESTORED) this.restoreTile(i, true);
    if (list.length) this.checkMilestones();
  }

  applyCorrupted(list) {
    for (const i of list) {
      this.setState(i, CORRUPTED);
      this.drawTile(i);
    }
  }

  // Corrupt restored tiles in a radius (Glitch). Returns how many were hit.
  corruptAround(x, y, radius, max = 10) {
    const hits = this.tilesInRadius(x, y, radius, RESTORED);
    // Never corrupt the core plaza: it is the player's safe anchor.
    const valid = hits.filter((i) => this.map.terrain[i] !== 'plaza');
    Phaser.Utils.Array.Shuffle(valid);
    const list = valid.slice(0, max);
    this.sparkle.setParticleTint(0xb04bff);
    list.forEach((i) => {
      this.setState(i, CORRUPTED);
      this.drawTile(i);
      const c = this.map.tileCenter(i);
      this.sparkle.explode(2, c.x, c.y);
    });
    return list.length;
  }

  // Repair corrupted tiles near the player. Returns the number repaired.
  repairAround(x, y, radius) {
    if (!this.corrupted.size) return 0;
    const hits = this.tilesInRadius(x, y, radius, CORRUPTED);
    hits.forEach((i) => this.restoreTile(i, true));
    if (hits.length) this.checkMilestones();
    return hits.length;
  }

  tilesInRadius(x, y, radius, state) {
    const out = [];
    const r2 = radius * radius;
    const tx0 = Math.max(0, Math.floor((x - radius) / TILE));
    const ty0 = Math.max(0, Math.floor((y - radius) / TILE));
    const tx1 = Math.min(this.map.w - 1, Math.floor((x + radius) / TILE));
    const ty1 = Math.min(this.map.h - 1, Math.floor((y + radius) / TILE));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const cx = tx * TILE + TILE / 2 - x;
        const cy = ty * TILE + TILE / 2 - y;
        if (cx * cx + cy * cy > r2) continue;
        const i = ty * MAP_W + tx;
        if (this.state[i] === state) out.push(i);
      }
    }
    return out;
  }

  checkMilestones() {
    const p = this.percent;
    let lvl = this.level;
    while (lvl < MILESTONES.length && p >= MILESTONES[lvl] - 1e-9) lvl++;
    if (lvl > this.level) {
      for (let l = this.level + 1; l <= lvl; l++) {
        this.level = l;
        this.decorations.setLevel(l, this.state);
        bus.emit(EV.MILESTONE, l);
      }
    }
  }

  // ---------------------------------------------------------------- animation

  getPop() {
    const img = this.pool.pop() || this.scene.add.image(0, 0, 'dot').setDepth(DEPTH.tiles + 0.5);
    img.setActive(true).setVisible(true);
    return img;
  }

  update() {
    if (!this.queue.length) return;
    // Faster when lots of tiles are waiting, so big deposits ripple outward quickly.
    const n = Math.min(this.queue.length, Math.max(3, Math.ceil(this.queue.length / 18)));
    for (let k = 0; k < n; k++) {
      const i = this.queue.shift();
      if (this.state[i] !== RESTORED) continue;
      const c = this.map.tileCenter(i);
      const pop = this.getPop();
      pop.setTexture(this.tileKey(i)).setPosition(c.x, c.y).setScale(0.2).setAlpha(0.2).setTintFill(0xffffff);
      this.scene.tweens.add({
        targets: pop,
        scale: 1,
        alpha: 1,
        duration: 240,
        ease: 'Back.easeOut',
        onUpdate: (tw) => {
          if (tw.progress > 0.35 && pop.tintFill) pop.clearTint();
        },
        onComplete: () => {
          this.drawTile(i);
          pop.setActive(false).setVisible(false);
          this.pool.push(pop);
        },
      });
      if (Math.random() < 0.35) {
        this.sparkle.setParticleTint(0xffffff);
        this.sparkle.explode(1, c.x, c.y);
      }
    }
  }

  // Instantly finish every queued animation (used by the final sequence).
  flush() {
    while (this.queue.length) {
      const i = this.queue.shift();
      if (this.state[i] === RESTORED) this.drawTile(i);
    }
  }
}
