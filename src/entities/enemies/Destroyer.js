// The Destroyer: large, slow, cannot be stunned. It marks danger zones around
// the player that erupt after a warning.

import { Enemy } from './Enemy.js';
import { COLORS } from '../../config.js';

export class Destroyer extends Enemy {
  constructor(scene, x, y) {
    super(scene, x, y, {
      kind: 'destroyer',
      texture: 'destroyer',
      color: COLORS.destroyer,
      radius: 20,
      speed: 46,
      stunnable: false,
      glowScale: 3.2,
    });
    this.zoneTimer = 3;
  }

  think(dt, ctx) {
    const p = ctx.player;
    if (p.safe) {
      const c = ctx.core;
      const dx = this.x - c.x;
      const dy = this.y - c.y;
      const d = Math.hypot(dx, dy) || 1;
      const ring = c.radius + 130;
      // Tangent around the home plus a pull toward the patrol ring
      const k = (ring - d) / 60;
      this.steer(-dy / d + (dx / d) * k, dx / d + (dy / d) * k, this.speed(ctx), 1.5, dt);
    } else {
      this.steer(p.x - this.x, p.y - this.y, this.speed(ctx), 1.5, dt);
    }
    this.separate(ctx.enemies, 60);
    this.avoidObstacles(dt);

    this.zoneTimer -= dt;
    if (this.zoneTimer <= 0 && p.alive && p.safe) this.zoneTimer = 1; // no zones while the player is home
    if (this.zoneTimer <= 0 && p.alive) {
      this.zoneTimer = (4.6 + Math.random() * 1.8) / ctx.difficulty.hazardRate;
      // Aim at where the player is heading
      const lead = 0.7;
      const add = (x, y, r) => {
        // Never mark a zone over the home: it is a safe haven
        if (Math.hypot(x - ctx.core.x, y - ctx.core.y) > ctx.core.radius + r * 0.6) ctx.hazards.add(x, y, r);
      };
      add(p.x + p.vel.x * lead, p.y + p.vel.y * lead, 62 + ctx.difficulty.level * 4);
      if (ctx.difficulty.level >= 3 && Math.random() < 0.4) {
        add(p.x + (Math.random() - 0.5) * 220, p.y + (Math.random() - 0.5) * 220, 54);
      }
      this.view.setTintFill(0xffffff);
      this.scene.time.delayedCall(70, () => this.alive && this.view.clearTint());
    }
  }

  render(dt) {
    super.render(dt);
    const breathe = 1 + Math.sin(this.time * 2.4) * 0.04;
    if (this.spawnTime <= 0) this.view.setScale(breathe, 2 - breathe);
  }
}
