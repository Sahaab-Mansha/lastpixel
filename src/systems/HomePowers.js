// Home power-ups. Every so often an orb appears inside a home zone (safe from
// enemies); walking into it grants a timed power: magnet, speed or shield.
//
// PowerOrbViews only draws orbs (used by solo and by the Team Up client, where
// the server decides spawns). HomePowers adds the solo spawn/pickup logic.

import { DEPTH, POWERS, POWER_SPAWN_MIN, POWER_SPAWN_MAX, POWER_ORB_LIFE, ZONE_RADIUS } from '../config.js';

const PICK_R = 26;

export class PowerOrbViews {
  constructor(scene) {
    this.scene = scene;
    this.orbs = new Map(); // id -> { x, y, type, icon, glow, ring, age }
    this.time = 0;
  }

  // Show exactly this list of orbs: [{ id, x, y, type }]
  sync(list) {
    const keep = new Set();
    for (const o of list) {
      keep.add(o.id);
      if (!this.orbs.has(o.id)) this.add(o.id, o.x, o.y, o.type);
    }
    for (const id of [...this.orbs.keys()]) if (!keep.has(id)) this.remove(id, false);
  }

  add(id, x, y, type) {
    const def = POWERS[type];
    const s = this.scene;
    const glow = s.add.image(x, y, 'glow').setTint(def.color).setBlendMode('ADD').setScale(2.2).setDepth(DEPTH.collectible);
    const ring = s.add.image(x, y, 'ring').setTint(def.color).setBlendMode('ADD').setScale(0.3).setAlpha(0.7).setDepth(DEPTH.collectible);
    const icon = s.add.image(x, y, `pow_${type}`).setDepth(DEPTH.collectible + 1).setScale(0);
    s.tweens.add({ targets: icon, scale: 1, duration: 450, ease: 'Back.easeOut' });
    this.orbs.set(id, { x, y, type, icon, glow, ring, age: Math.random() * 3, life: 0 });
  }

  // picked: play a short pop instead of just vanishing
  remove(id, picked = true) {
    const o = this.orbs.get(id);
    if (!o) return;
    this.orbs.delete(id);
    if (picked) {
      const r = this.scene.add.image(o.x, o.y, 'ring').setTint(POWERS[o.type].color).setBlendMode('ADD').setScale(0.2).setDepth(DEPTH.fx);
      this.scene.tweens.add({ targets: r, scale: 1.6, alpha: { from: 1, to: 0 }, duration: 450, onComplete: () => r.destroy() });
    }
    o.icon.destroy();
    o.glow.destroy();
    o.ring.destroy();
  }

  update(dt) {
    this.time += dt;
    for (const o of this.orbs.values()) {
      o.age += dt;
      o.life += dt;
      // Blink during the last 4 seconds before the orb expires
      const left = POWER_ORB_LIFE - o.life;
      const vis = left > 4 || Math.floor(o.life * (left < 1.5 ? 12 : 6)) % 2 === 0;
      o.icon.setVisible(vis);
      o.glow.setVisible(vis);
      const bob = Math.sin(o.age * 3) * 3;
      o.icon.setY(o.y - 6 + bob);
      o.glow.setY(o.y - 6 + bob).setAlpha(0.45 + Math.sin(o.age * 5) * 0.15);
      const k = (o.age % 1.4) / 1.4;
      o.ring.setScale(0.25 + k * 0.5).setAlpha(0.7 * (1 - k));
    }
  }

  clear() {
    for (const id of [...this.orbs.keys()]) this.remove(id, false);
  }
}

// Random point inside a home ring, away from the core sprite in the middle.
export function homeSpot(home, rand = Math.random) {
  const a = rand() * Math.PI * 2;
  const r = 34 + rand() * (ZONE_RADIUS - 52);
  return { x: home.x + Math.cos(a) * r, y: home.y + Math.sin(a) * r };
}

let lastType = null;
export function randomPowerType(rand = Math.random) {
  const types = Object.keys(POWERS).filter((t) => t !== lastType);
  lastType = types[Math.floor(rand() * types.length)];
  return lastType;
}

// Solo: one orb at a time at the core.
export class HomePowers {
  constructor(scene, home) {
    this.home = home;
    this.views = new PowerOrbViews(scene);
    this.timer = 14; // the first one comes early so players discover it
    this.current = null;
    this.nextId = 1;
  }

  // Returns the power type picked up this frame, or null.
  update(dt, player) {
    this.views.update(dt);
    if (this.current) {
      const c = this.current;
      if (player.alive && Math.hypot(player.x - c.x, player.y - c.y) < PICK_R) {
        this.views.remove(c.id, true);
        this.current = null;
        this.timer = POWER_SPAWN_MIN + Math.random() * (POWER_SPAWN_MAX - POWER_SPAWN_MIN);
        return c.type;
      }
      c.life += dt;
      if (c.life >= POWER_ORB_LIFE) {
        // Nobody grabbed it: it fades away and another comes later
        this.views.remove(c.id, false);
        this.current = null;
        this.timer = POWER_SPAWN_MIN + Math.random() * (POWER_SPAWN_MAX - POWER_SPAWN_MIN);
      }
      return null;
    }
    this.timer -= dt;
    if (this.timer <= 0) {
      const pt = homeSpot(this.home);
      this.current = { id: this.nextId++, x: pt.x, y: pt.y, type: randomPowerType(), life: 0 };
      this.views.add(this.current.id, pt.x, pt.y, this.current.type);
      return 'spawned';
    }
    return null;
  }

  clear() {
    this.views.clear();
    this.current = null;
  }
}

// Glowing aura around a powered-up player (solo player and Team Up avatars).
export class PowerAura {
  constructor(scene) {
    this.ring = scene.add.image(0, 0, 'ring').setBlendMode('ADD').setVisible(false).setDepth(DEPTH.trail);
    this.bubble = scene.add.image(0, 0, 'glow').setBlendMode('ADD').setVisible(false).setScale(1.5);
    this.time = 0;
  }

  update(dt, x, y, type, timeLeft, depth) {
    this.time += dt;
    const def = type ? POWERS[type] : null;
    // Blink during the last 2 seconds
    const on = !!def && (timeLeft > 2 || Math.floor(this.time * 8) % 2 === 0);
    this.ring.setVisible(on);
    this.bubble.setVisible(on && type === 'shield');
    if (!on) return;
    const pulse = 1 + Math.sin(this.time * 6) * 0.06;
    this.ring.setTint(def.color).setPosition(x, y).setScale((type === 'magnet' ? 0.62 : 0.42) * pulse).setAlpha(type === 'magnet' ? 0.35 : 0.7).setRotation(this.time * 2);
    if (type === 'shield') this.bubble.setTint(def.color).setPosition(x, y).setAlpha(0.35 + Math.sin(this.time * 5) * 0.1).setDepth(depth + 0.02);
  }

  destroy() {
    this.ring.destroy();
    this.bubble.destroy();
  }
}
