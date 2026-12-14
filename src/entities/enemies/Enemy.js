// Shared enemy behaviour: physics body, spawn-in, stun, glow and rendering.

import Phaser from 'phaser';
import { DEPTH, sortDepth } from '../../config.js';

export class Enemy {
  constructor(scene, x, y, opts) {
    this.scene = scene;
    this.kind = opts.kind;
    this.color = opts.color;
    this.radius = opts.radius;
    this.baseSpeed = opts.speed;
    this.stunnable = opts.stunnable !== false;
    this.damageRadius = opts.radius;

    this.sprite = scene.physics.add.image(x, y, 'dot').setVisible(false);
    this.sprite.setCircle(this.radius, 2 - this.radius, 2 - this.radius);
    this.sprite.setCollideWorldBounds(true);
    this.body = this.sprite.body;

    this.view = scene.add.image(x, y, opts.texture);
    this.shadow = scene.add.image(x, y, 'shadow').setDepth(DEPTH.collectible - 1).setScale(opts.radius / 10, 1);
    this.glow = scene.add.image(x, y, 'glow').setTint(this.color).setBlendMode('ADD').setScale(opts.glowScale || 1.7).setAlpha(0.55);
    this.stars = [0, 1, 2].map(() => scene.add.image(x, y, 'star').setScale(0.6).setTint(0xfff27a).setVisible(false).setDepth(DEPTH.fx));

    this.vel = new Phaser.Math.Vector2();
    this.stunTime = 0;
    this.spawnTime = 0.6;
    this.time = Math.random() * 10;
    this.alive = true;
    this.unstick = 0;
    this.unstickDir = 1;
    this.detourX = 0;
    this.detourY = 0;
    this.recentStuck = 0;
    this.deflectT = 0;
    this.deflectX = 0;
    this.deflectY = 0;
    this.stuckCheck = 0.4;
    this.lastX = x;
    this.lastY = y;

    this.view.setScale(0);
    scene.tweens.add({ targets: this.view, scale: 1, duration: 500, ease: 'Back.easeOut' });
  }

  get x() {
    return this.sprite.x;
  }

  get y() {
    return this.sprite.y;
  }

  get harmful() {
    return this.alive && this.spawnTime <= 0 && this.stunTime <= 0;
  }

  get stunned() {
    return this.stunTime > 0;
  }

  speed(ctx) {
    return this.baseSpeed * ctx.difficulty.speedFactor;
  }

  stun(seconds) {
    if (!this.stunnable) return false;
    this.stunTime = seconds;
    this.vel.set(0, 0);
    this.body.setVelocity(0, 0);
    this.view.setTintFill(0xffffff);
    this.scene.time.delayedCall(80, () => this.alive && this.view.setTint(0x8899bb));
    return true;
  }

  // Steer current velocity toward a desired velocity.
  steer(dx, dy, speed, accel, dt) {
    const len = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, accel * dt);
    this.vel.x += ((dx / len) * speed - this.vel.x) * k;
    this.vel.y += ((dy / len) * speed - this.vel.y) * k;
  }

  // Get around obstacles: when blocked (or not making progress), commit to a
  // fixed detour along the obstacle for a short while instead of pushing into it.
  avoidObstacles(dt) {
    const b = this.body.blocked;
    const t = this.body.touching;
    let nx = 0;
    let ny = 0;
    if (b.left || t.left) nx += 1;
    if (b.right || t.right) nx -= 1;
    if (b.up || t.up) ny += 1;
    if (b.down || t.down) ny -= 1;

    // Progress check: catches cases the blocked flags miss (corners, seams).
    this.stuckCheck -= dt;
    let stuck = false;
    if (this.stuckCheck <= 0) {
      const moved = Math.hypot(this.x - this.lastX, this.y - this.lastY);
      const wanted = Math.hypot(this.vel.x, this.vel.y) * 0.4;
      stuck = wanted > 12 && moved < wanted * 0.3;
      this.stuckCheck = 0.4;
      this.lastX = this.x;
      this.lastY = this.y;
    }

    const pushing = (nx || ny) && this.vel.x * nx + this.vel.y * ny < 0;
    if (this.unstick <= 0 && (pushing || stuck)) {
      if (!nx && !ny) {
        // No contact info: back off opposite to where we were going
        const l = Math.hypot(this.vel.x, this.vel.y) || 1;
        nx = -this.vel.x / l;
        ny = -this.vel.y / l;
      }
      const nl = Math.hypot(nx, ny);
      nx /= nl;
      ny /= nl;
      // Two tangents along the obstacle: take the one closer to where we want to
      // go; if we got stuck again soon after a detour, try the other side.
      const along = -ny * this.vel.x + nx * this.vel.y;
      let dir = along === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(along);
      if (this.recentStuck > 0) dir = -this.unstickDir;
      this.unstickDir = dir;
      this.detourX = -ny * dir + nx * 0.35;
      this.detourY = nx * dir + ny * 0.35;
      this.unstick = stuck ? 0.9 : 0.55;
      this.recentStuck = 1.5;
    }
    if (this.recentStuck > 0) this.recentStuck -= dt;
    if (this.unstick > 0) {
      this.unstick -= dt;
      const s = Math.max(Math.hypot(this.vel.x, this.vel.y), this.baseSpeed * 0.7);
      const l = Math.hypot(this.detourX, this.detourY) || 1;
      this.vel.x = (this.detourX / l) * s;
      this.vel.y = (this.detourY / l) * s;
    }
  }

  // Called when the home ring pushes the enemy out (normal points outward).
  deflect(nx, ny) {
    // A chaser wandering away from the home is already leaving: sliding along
    // the edge would only keep it there
    if (this.deflectT > 0 || this.roam) return;
    const tangent = -ny * this.vel.x + nx * this.vel.y;
    const dir = Math.abs(tangent) > 1 ? Math.sign(tangent) : Math.random() < 0.5 ? -1 : 1;
    const dx = nx * 0.6 - ny * dir;
    const dy = ny * 0.6 + nx * dir;
    const l = Math.hypot(dx, dy);
    this.deflectX = dx / l;
    this.deflectY = dy / l;
    this.deflectT = 0.7 + Math.random() * 0.5;
  }

  separate(others, dist = 40) {
    for (const o of others) {
      if (o === this || !o.alive) continue;
      const dx = this.x - o.x;
      const dy = this.y - o.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > 0.01 && d2 < dist * dist) {
        const d = Math.sqrt(d2);
        this.vel.x += (dx / d) * (dist - d) * 2;
        this.vel.y += (dy / d) * (dist - d) * 2;
      }
    }
  }

  update(dt, ctx) {
    this.time += dt;
    if (!this.alive) return;
    if (this.spawnTime > 0) {
      this.spawnTime -= dt;
      this.body.setVelocity(0, 0);
    } else if (this.stunTime > 0) {
      this.stunTime -= dt;
      this.body.setVelocity(0, 0);
      if (this.stunTime <= 0) this.view.clearTint();
    } else {
      this.think(dt, ctx);
      if (this.deflectT > 0) {
        // Bounced off the home ring: slide around and away from it for a moment
        this.deflectT -= dt;
        const s = Math.max(Math.hypot(this.vel.x, this.vel.y), this.baseSpeed * 0.8);
        this.vel.set(this.deflectX * s, this.deflectY * s);
      }
      this.body.setVelocity(this.vel.x, this.vel.y);
    }
    this.render(dt);
  }

  think() {}

  render() {
    const v = this.view;
    v.setPosition(this.x, this.y);
    v.setDepth(sortDepth(this.y));
    if (Math.abs(this.vel.x) > 5) v.setFlipX(this.vel.x < 0);
    this.shadow.setPosition(this.x, this.y + this.radius + 2);
    this.glow.setPosition(this.x, this.y).setDepth(v.depth - 0.01);
    this.glow.setAlpha((this.stunned ? 0.2 : 0.45) + Math.sin(this.time * 5) * 0.1);
    const stunned = this.stunned;
    this.stars.forEach((s, i) => {
      s.setVisible(stunned);
      if (!stunned) return;
      const a = this.time * 6 + (i / 3) * Math.PI * 2;
      s.setPosition(this.x + Math.cos(a) * this.radius * 1.3, this.y - this.radius - 6 + Math.sin(a) * 4);
    });
  }

  // Victory: the corruption is cleansed into colourful pixels.
  purify(burst) {
    if (!this.alive) return;
    this.alive = false;
    burst.explode(30, this.x, this.y);
    this.scene.tweens.add({
      targets: [this.view, this.glow, this.shadow],
      scale: 0,
      alpha: 0,
      duration: 400,
      onComplete: () => this.destroy(),
    });
    this.stars.forEach((s) => s.setVisible(false));
    this.body.setVelocity(0, 0);
  }

  destroy() {
    this.alive = false;
    [this.sprite, this.view, this.shadow, this.glow, ...this.stars].forEach((o) => o.active !== false && o.destroy());
  }
}
