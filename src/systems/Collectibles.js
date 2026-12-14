// Scattered pixels: spawning (riskier spots as the world heals), magnet pull,
// pickup detection and pooling.

import Phaser from 'phaser';
import { PIXEL_COLORS, TARGET_PIXELS_ON_MAP, DEPTH, CENTER_X, CENTER_Y, ZONE_RADIUS, WORLD_W, WORLD_H, POWER_MAGNET_R } from '../config.js';

const PICK_R = 20;
const MAGNET_R = 70;

export class Collectibles {
  constructor(scene, map, target = TARGET_PIXELS_ON_MAP) {
    this.scene = scene;
    this.target = target;
    this.map = map;
    this.items = [];
    this.pool = [];
    this.spawnTimer = 0;
    this.time = 0;
    this.burst = scene.add
      .particles(0, 0, 'dot', {
        lifespan: 450,
        speed: { min: 50, max: 160 },
        scale: { start: 0.9, end: 0 },
        alpha: { start: 1, end: 0 },
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.fx);
  }

  get count() {
    return this.items.length;
  }

  make() {
    const p = this.pool.pop();
    if (p) {
      p.sprite.setVisible(true).setActive(true);
      p.glow.setVisible(true);
      return p;
    }
    return {
      sprite: this.scene.add.image(0, 0, 'px').setDepth(DEPTH.collectible),
      glow: this.scene.add.image(0, 0, 'glow').setBlendMode('ADD').setScale(0.7).setDepth(DEPTH.collectible - 0.5),
    };
  }

  spawn(x, y, color = Phaser.Utils.Array.GetRandom(PIXEL_COLORS), fromX, fromY) {
    const it = this.make();
    it.x = x;
    it.y = y;
    it.color = color;
    it.phase = Math.random() * Math.PI * 2;
    it.age = 0;
    it.pullable = fromX === undefined ? 0 : 0.6; // dropped pixels can't be re-grabbed instantly
    it.sprite.setTint(color).setPosition(fromX ?? x, fromY ?? y).setScale(0);
    it.glow.setTint(color).setPosition(it.sprite.x, it.sprite.y).setAlpha(0);
    this.scene.tweens.add({ targets: it.sprite, scale: 1, duration: 350, ease: 'Back.easeOut' });
    if (fromX !== undefined) {
      it.sprite.setPosition(fromX, fromY);
      this.scene.tweens.add({ targets: it.sprite, x, y, duration: 420, ease: 'Quad.easeOut' });
    }
    this.items.push(it);
    return it;
  }

  // Pick a spawn point. As progress rises, pixels appear farther from the core
  // and closer to enemies.
  spawnRandom(progress, dangers = [], player) {
    let best = null;
    let bestScore = -Infinity;
    const target = Phaser.Math.Linear(300, 820, progress) + (Math.random() - 0.5) * 700;
    for (let k = 0; k < 8; k++) {
      const x = 40 + Math.random() * (WORLD_W - 80);
      const y = 40 + Math.random() * (WORLD_H - 80);
      if (!this.map.isFree(x, y)) continue;
      const dc = Phaser.Math.Distance.Between(x, y, CENTER_X, CENTER_Y);
      if (dc < ZONE_RADIUS + 40) continue;
      if (player && Phaser.Math.Distance.Between(x, y, player.x, player.y) < 60) continue;
      let score = -Math.abs(dc - target) / 100;
      for (const d of dangers) {
        const dd = Phaser.Math.Distance.Between(x, y, d.x, d.y);
        if (dd < 260) score += progress * 2.5 * (1 - dd / 260);
      }
      score += Math.random() * 0.8;
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
    if (best) this.spawn(best.x, best.y);
  }

  fill(progress, player) {
    while (this.items.length < this.target) {
      const before = this.items.length;
      this.spawnRandom(progress, [], player);
      if (this.items.length === before) break;
    }
  }

  remove(it) {
    const i = this.items.indexOf(it);
    if (i >= 0) this.items.splice(i, 1);
    this.scene.tweens.killTweensOf(it.sprite);
    it.sprite.setVisible(false).setActive(false);
    it.glow.setVisible(false);
    this.pool.push(it);
  }

  // Returns the list of pixels picked up this frame.
  update(dt, player, progress, dangers, inFlight, allowSpawn = true) {
    this.time += dt;
    const picked = [];
    const canCarry = player.alive && player.capacityLeft > 0;
    let full = false;
    for (let n = this.items.length - 1; n >= 0; n--) {
      const it = this.items[n];
      it.age += dt;
      if (it.pullable > 0) it.pullable -= dt;
      const s = it.sprite;
      const dx = player.x - s.x;
      const dy = player.y - s.y;
      const d2 = dx * dx + dy * dy;
      if (it.pullable <= 0 && player.alive) {
        if (d2 < PICK_R * PICK_R) {
          if (canCarry && player.capacityLeft - picked.length > 0) {
            picked.push(it);
            continue;
          }
          full = true;
        } else if (canCarry && d2 < (player.power === 'magnet' ? POWER_MAGNET_R ** 2 : MAGNET_R * MAGNET_R)) {
          const d = Math.sqrt(d2);
          const pull = player.power === 'magnet' ? Math.max(260, (1 - d / POWER_MAGNET_R) * 700) * dt : (1 - d / MAGNET_R) * 360 * dt;
          s.x += (dx / d) * pull;
          s.y += (dy / d) * pull;
          it.x = s.x;
          it.y = s.y;
        }
      }
      const bob = Math.sin(this.time * 3 + it.phase) * 2.5;
      if (!this.scene.tweens.isTweening(s)) s.setPosition(it.x, it.y + bob);
      s.setAngle(Math.sin(this.time * 2 + it.phase) * 8);
      it.glow.setPosition(s.x, s.y).setAlpha(Math.min(1, it.age * 3) * (0.45 + Math.sin(this.time * 4 + it.phase) * 0.15));
    }
    picked.forEach((it) => {
      this.burst.setParticleTint(it.color);
      this.burst.explode(8, it.sprite.x, it.sprite.y);
      this.remove(it);
    });

    // Keep the world stocked
    const total = this.items.length + inFlight;
    this.spawnTimer -= dt;
    if (allowSpawn && total < this.target && this.spawnTimer <= 0) {
      this.spawnTimer = 0.35;
      this.spawnRandom(progress, dangers, player);
    }
    return { picked, full };
  }

  clear() {
    [...this.items].forEach((it) => this.remove(it));
  }
}
