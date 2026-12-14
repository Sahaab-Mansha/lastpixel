// The Glitch: erratic movement, short teleports, and periodic bursts that
// corrupt nearby reconstructed tiles.

import Phaser from 'phaser';
import { Enemy } from './Enemy.js';
import { COLORS, DEPTH } from '../../config.js';

export class Glitch extends Enemy {
  constructor(scene, x, y) {
    super(scene, x, y, { kind: 'glitch', texture: 'glitch', color: COLORS.purple, radius: 10, speed: 120 });
    this.dirTimer = 0;
    this.blinkTimer = 3 + Math.random() * 3;
    this.corruptTimer = 5 + Math.random() * 2;
    this.charging = 0;
    this.ghostA = scene.add.image(x, y, 'glitch').setTint(0x00ffff).setBlendMode('ADD').setAlpha(0.4);
    this.ghostB = scene.add.image(x, y, 'glitch').setTint(0xff0055).setBlendMode('ADD').setAlpha(0.4);
    this.ring = scene.add.image(x, y, 'ring').setTint(COLORS.purple).setBlendMode('ADD').setAlpha(0).setDepth(DEPTH.hazard);
    this.speedMul = 1;
  }

  think(dt, ctx) {
    const speed = this.speed(ctx);
    this.dirTimer -= dt;
    if (this.dirTimer <= 0) {
      this.dirTimer = 0.25 + Math.random() * 0.8;
      // Wander, sometimes toward the player, sometimes toward the core's restored land
      const r = Math.random();
      let a;
      const nearHome = Math.hypot(this.x - ctx.core.x, this.y - ctx.core.y) < ctx.core.radius + 60;
      if (nearHome) a = Math.atan2(this.y - ctx.core.y, this.x - ctx.core.x) + (Math.random() - 0.5) * 2.2;
      else if (r < 0.3 && !ctx.player.safe) a = Math.atan2(ctx.player.y - this.y, ctx.player.x - this.x);
      else if (r < 0.55) a = Math.atan2(ctx.core.y - this.y, ctx.core.x - this.x) + (Math.random() - 0.5) * 1.5;
      else a = Math.random() * Math.PI * 2;
      this.speedMul = 0.4 + Math.random() * 1.1;
      this.vel.set(Math.cos(a) * speed * this.speedMul, Math.sin(a) * speed * this.speedMul);
    }
    this.avoidObstacles(dt);

    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkTimer = 3 + Math.random() * 3.5;
      this.blink(ctx);
    }

    this.corruptTimer -= dt;
    if (this.corruptTimer <= 0 && this.charging <= 0) {
      this.charging = 0.7;
      this.ring.setAlpha(0.8).setScale(0.2);
      this.scene.tweens.add({ targets: this.ring, scale: 1.2, alpha: 0.1, duration: 700 });
    }
    if (this.charging > 0) {
      this.charging -= dt;
      this.vel.scale(0.85);
      if (this.charging <= 0) {
        this.corruptTimer = (6.5 + Math.random() * 2.5) / ctx.difficulty.corruptRate;
        const hit = ctx.recon.corruptAround(this.x, this.y, 74, 6 + ctx.difficulty.level);
        if (hit > 0) ctx.onCorrupt(this, hit);
      }
    }
  }

  blink(ctx) {
    // Teleport a short distance, preferring restored ground
    for (let k = 0; k < 10; k++) {
      const a = Math.random() * Math.PI * 2;
      const d = 90 + Math.random() * 160;
      const x = Phaser.Math.Clamp(this.x + Math.cos(a) * d, 30, ctx.worldW - 30);
      const y = Phaser.Math.Clamp(this.y + Math.sin(a) * d, 30, ctx.worldH - 30);
      if (!ctx.map.isFree(x, y)) continue;
      const i = ctx.map.tileAt(x, y);
      if (k < 7 && ctx.recon.state[i] !== 1) continue;
      ctx.onBlink(this, this.x, this.y, x, y);
      this.sprite.setPosition(x, y);
      this.body.reset(x, y);
      return;
    }
  }

  render(dt) {
    super.render(dt);
    const v = this.view;
    const jitter = Math.random() < 0.25 ? 3 : 0;
    v.x += (Math.random() - 0.5) * jitter;
    const split = 2 + Math.sin(this.time * 9) * 1.5 + (this.charging > 0 ? 3 : 0);
    this.ghostA.setPosition(v.x - split, v.y).setDepth(v.depth - 0.005).setFlipX(v.flipX).setScale(v.scale);
    this.ghostB.setPosition(v.x + split, v.y).setDepth(v.depth - 0.005).setFlipX(v.flipX).setScale(v.scale);
    const flicker = Math.random() < 0.06;
    v.setAlpha(flicker ? 0.3 : 1);
    this.ring.setPosition(this.x, this.y);
    if (this.charging > 0 && !this.stunned) v.setTint(Math.random() < 0.5 ? 0xffffff : 0xff6bff);
    else if (!this.stunned) v.clearTint();
  }

  destroy() {
    [this.ghostA, this.ghostB, this.ring].forEach((o) => o.destroy());
    super.destroy();
  }

  purify(burst) {
    this.ghostA.setVisible(false);
    this.ghostB.setVisible(false);
    super.purify(burst);
  }
}
