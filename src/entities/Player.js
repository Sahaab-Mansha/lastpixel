// The last pixel: movement, dash, damage/invulnerability and the trail of
// carried pixels that follows it around.

import Phaser from 'phaser';
import { PLAYER, DEPTH, POWERS, POWER_SPEED_MUL, sortDepth } from '../config.js';
import { PowerAura } from '../systems/HomePowers.js';

const HISTORY = 160;

export class Player {
  constructor(scene, x, y, skin) {
    this.scene = scene;
    this.skin = skin;
    // Invisible physics body; the visible sprite (view) squashes and hops freely.
    this.sprite = scene.physics.add.image(x, y, 'dot').setVisible(false);
    this.sprite.setCircle(PLAYER.radius, 2 - PLAYER.radius, 2 - PLAYER.radius);
    this.sprite.setCollideWorldBounds(true);
    this.body = this.sprite.body;
    this.view = scene.add.image(x, y, `player_${skin.id}`);

    this.shadow = scene.add.image(x, y + 12, 'shadow').setDepth(DEPTH.collectible - 1).setAlpha(0.8);
    this.glow = scene.add.image(x, y, 'glow').setTint(skin.color).setBlendMode('ADD').setScale(1.6).setAlpha(0.55);

    this.lives = PLAYER.lives;
    this.carried = []; // colours of carried pixels
    this.invuln = 0;
    this.dashTime = 0;
    this.dashCooldown = 0;
    this.knock = 0;
    this.facing = new Phaser.Math.Vector2(1, 0);
    this.vel = new Phaser.Math.Vector2();
    this.alive = true;
    this.frozen = false;
    this.time = 0;
    this.power = null; // 'magnet' | 'speed' | 'shield' | 'freeze' | 'feather' (home power-ups)
    this.powerT = 0;
    this.safe = false; // inside the home zone: enemies cannot hurt you
    this.aura = new PowerAura(scene);

    // Position history drives the carried-pixel trail
    this.history = [];
    for (let i = 0; i < HISTORY; i++) this.history.push({ x, y });
    this.trail = [];
    for (let i = 0; i < PLAYER.capacity; i++) {
      this.trail.push(scene.add.image(x, y, 'px').setScale(0.75).setVisible(false).setDepth(DEPTH.trail));
    }
    this.trailGlow = scene.add.image(x, y, 'softglow').setBlendMode('ADD').setAlpha(0).setDepth(DEPTH.trail - 1);

    this.ghosts = scene.add
      .particles(0, 0, `player_${skin.id}`, {
        lifespan: 260,
        alpha: { start: 0.6, end: 0 },
        tint: skin.color,
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.sorted - 1);
    this.dashBurst = scene.add
      .particles(0, 0, 'dot', {
        lifespan: 380,
        speed: { min: 40, max: 160 },
        scale: { start: 1, end: 0 },
        tint: skin.color,
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.fx);
  }

  get x() {
    return this.sprite.x;
  }

  get y() {
    return this.sprite.y;
  }

  get dashing() {
    return this.dashTime > 0;
  }

  get invulnerable() {
    return this.invuln > 0 || this.dashing || !this.alive || this.frozen;
  }

  givePower(type) {
    this.power = type;
    this.powerT = POWERS[type].dur;
  }

  get capacityLeft() {
    return PLAYER.capacity - this.carried.length;
  }

  get dashReady() {
    return this.dashCooldown <= 0;
  }

  get dashCharge() {
    return 1 - Math.max(0, this.dashCooldown) / PLAYER.dashCooldown;
  }

  tryDash(dir) {
    if (!this.alive || this.frozen || this.dashCooldown > 0) return false;
    if (dir && dir.lengthSq() > 0.01) this.facing.copy(dir).normalize();
    this.dashTime = PLAYER.dashTime;
    this.dashCooldown = PLAYER.dashCooldown;
    this.vel.copy(this.facing).scale(PLAYER.dashSpeed);
    this.dashBurst.explode(14, this.x, this.y);
    return true;
  }

  hurt(fromX, fromY) {
    this.lives--;
    this.invuln = PLAYER.invuln;
    const away = new Phaser.Math.Vector2(this.x - fromX, this.y - fromY);
    if (away.lengthSq() < 0.01) away.set(1, 0);
    away.normalize().scale(420);
    this.vel.copy(away);
    this.knock = 0.22;
    this.view.setTintFill(0xffffff);
    this.scene.time.delayedCall(90, () => {
      this.view.clearTint();
      if (this.skin.prism) this.view.setTint(0xffffff);
    });
  }

  update(dt, move) {
    this.time += dt;
    if (this.invuln > 0) this.invuln -= dt;
    if (this.dashCooldown > 0) this.dashCooldown -= dt;
    if (this.powerT > 0) {
      this.powerT -= dt;
      if (this.powerT <= 0) this.power = null;
    }

    if (!this.alive || this.frozen) {
      this.body.setVelocity(0, 0);
    } else if (this.dashTime > 0) {
      this.dashTime -= dt;
      this.ghosts.emitParticleAt(this.x, this.y, 1);
      if (this.dashTime <= 0) this.vel.scale(0.45);
    } else if (this.knock > 0) {
      this.knock -= dt;
      this.vel.scale(Math.pow(0.02, dt));
    } else {
      const boost = this.power === 'speed' ? POWER_SPEED_MUL : 1;
      const load = this.power === 'feather' ? 0 : this.carried.length * PLAYER.loadSlowdown;
      const speed = PLAYER.speed * boost * (1 - load);
      if (boost > 1 && move.lengthSq() > 0.25 && Math.random() < 0.35) this.ghosts.emitParticleAt(this.x, this.y, 1);
      const tx = move.x * speed;
      const ty = move.y * speed;
      const k = Math.min(1, dt * PLAYER.accel);
      this.vel.x += (tx - this.vel.x) * k;
      this.vel.y += (ty - this.vel.y) * k;
      if (move.lengthSq() > 0.01) this.facing.copy(move).normalize();
    }
    if (this.alive && !this.frozen) this.body.setVelocity(this.vel.x, this.vel.y);
    // keep internal velocity in sync after collisions
    if (this.body.blocked.left || this.body.blocked.right) this.vel.x *= 0.2;
    if (this.body.blocked.up || this.body.blocked.down) this.vel.y *= 0.2;

    this.render(dt);
    this.aura.update(dt, this.x, this.y, this.alive ? this.power : null, this.powerT, this.view.depth);
  }

  render(dt) {
    const s = this.view;
    s.setPosition(this.sprite.x, this.sprite.y);
    const speed = this.vel.length();
    const moving = speed > 30;
    // squash & stretch + hop while moving
    const hop = moving ? Math.abs(Math.sin(this.time * 14)) * 3 : 0;
    const stretch = this.dashing ? 0.25 : Math.min(0.12, speed / 2000);
    s.setScale(1 + stretch, 1 - stretch * 0.8);
    if (Math.abs(this.facing.x) > 0.2) s.setFlipX(this.facing.x < 0);
    s.setDisplayOrigin(12, 12 + hop);
    s.setDepth(sortDepth(s.y));

    if (this.skin.prism) {
      const c = Phaser.Display.Color.HSVToRGB((this.time * 0.25) % 1, 0.65, 1);
      const col = Phaser.Display.Color.GetColor(c.r, c.g, c.b);
      if (!s.tintFill) s.setTint(col);
      this.glow.setTint(col);
    }

    // invulnerability flicker
    s.setAlpha(this.invuln > 0 && this.alive ? (Math.floor(this.time * 18) % 2 ? 0.35 : 1) : 1);

    this.shadow.setPosition(s.x, s.y + 12).setScale(1 - hop * 0.04, 1);
    this.glow.setPosition(s.x, s.y - hop).setDepth(s.depth - 0.01);
    this.glow.setAlpha(this.dashing ? 0.9 : 0.5 + Math.sin(this.time * 4) * 0.08);

    // trail
    const last = this.history[0];
    if (Phaser.Math.Distance.Squared(last.x, last.y, s.x, s.y) > 4) {
      const p = this.history.pop();
      p.x = s.x;
      p.y = s.y;
      this.history.unshift(p);
    }
    const n = this.carried.length;
    for (let i = 0; i < this.trail.length; i++) {
      const t = this.trail[i];
      if (i >= n) {
        t.setVisible(false);
        continue;
      }
      const h = this.history[Math.min(HISTORY - 1, 4 + i * 4)];
      const bob = Math.sin(this.time * 6 + i * 0.7) * 2;
      t.setVisible(true)
        .setPosition(t.x + (h.x - t.x) * Math.min(1, dt * 18), t.y + (h.y - 10 + bob - t.y) * Math.min(1, dt * 18))
        .setTint(this.carried[i]);
    }
    if (n > 0) {
      const mid = this.trail[Math.floor((n - 1) / 2)];
      this.trailGlow.setPosition(mid.x, mid.y).setAlpha(0.1 + n * 0.012).setScale(0.5 + n * 0.06).setTint(this.carried[n - 1]);
    } else this.trailGlow.setAlpha(0);
  }

  // Trail positions in order (used for fly-out animations)
  trailPosition(i) {
    const t = this.trail[i];
    return t && t.visible ? { x: t.x, y: t.y } : { x: this.x, y: this.y };
  }

  addPixel(color) {
    if (this.carried.length >= PLAYER.capacity) return;
    this.carried.push(color);
    const t = this.trail[this.carried.length - 1];
    if (t) t.setPosition(this.x, this.y - 10);
  }

  setSkin(skin) {
    this.skin = skin;
    this.view.setTexture(`player_${skin.id}`);
    this.glow.setTint(skin.color);
    this.ghosts.setTexture(`player_${skin.id}`);
    this.ghosts.setParticleTint(skin.color);
    this.dashBurst.setParticleTint(skin.color);
    if (!skin.prism) this.view.clearTint();
  }

  destroy() {
    [this.sprite, this.view, this.shadow, this.glow, this.trailGlow, this.ghosts, this.dashBurst, ...this.trail].forEach((o) => o.destroy());
    this.aura.destroy();
  }
}
