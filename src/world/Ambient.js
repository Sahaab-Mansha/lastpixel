// Ambient life: void dust at the start, then fireflies (25%), water sparkles
// (50%), petals (75%) and fireworks for the final restoration.

import Phaser from 'phaser';
import { DEPTH, PIXEL_COLORS, WORLD_W, WORLD_H } from '../config.js';

const RESTORED = 1;

export class Ambient {
  constructor(scene, map, recon) {
    this.scene = scene;
    this.map = map;
    this.recon = recon;
    this.level = 0;
    const cam = scene.cameras.main;

    // Picks a random point in view, optionally on a restored tile of given types.
    const zone = (types, restored = true, tries = 12) => ({
      getRandomPoint: (vec) => {
        const v = cam.worldView;
        for (let k = 0; k < tries; k++) {
          const x = v.x + Math.random() * v.width;
          const y = v.y + Math.random() * v.height;
          const i = map.tileAt(x, y);
          if (i < 0) continue;
          const ok = restored ? recon.state[i] === RESTORED : recon.state[i] !== RESTORED;
          if (ok && (!types || types.includes(map.terrain[i]))) {
            vec.x = x;
            vec.y = y;
            return vec;
          }
        }
        vec.x = -9999;
        vec.y = -9999;
        return vec;
      },
    });

    this.dust = scene.add
      .particles(0, 0, 'spark', {
        emitZone: { type: 'random', source: zone(null, false, 4) },
        lifespan: { min: 3000, max: 6000 },
        speedX: { min: -8, max: 8 },
        speedY: { min: -14, max: -2 },
        alpha: { onEmit: () => 0, onUpdate: (p, k, t) => Math.sin(t * Math.PI) * 0.8 },
        scale: { min: 1, max: 2 },
        tint: [0x3a4466, 0x5a5f88, 0x2b3150],
        frequency: 60,
      })
      .setDepth(DEPTH.ambient);

    this.fireflies = scene.add
      .particles(0, 0, 'dot', {
        emitZone: { type: 'random', source: zone(['grass', 'forest', 'meadow']) },
        lifespan: { min: 2500, max: 4500 },
        speed: { min: 4, max: 18 },
        scale: { min: 0.4, max: 0.8 },
        tint: [0xfff27a, 0xc8ff6a, 0x9ffcff],
        alpha: { onEmit: () => 0, onUpdate: (p, k, t) => Math.sin(t * Math.PI) * (0.6 + 0.4 * Math.sin(t * 30)) },
        blendMode: 'ADD',
        frequency: 140,
        emitting: false,
      })
      .setDepth(DEPTH.fx - 1);

    this.water = scene.add
      .particles(0, 0, 'spark', {
        emitZone: { type: 'random', source: zone(['water', 'deep']) },
        lifespan: { min: 600, max: 1100 },
        speedX: { min: -6, max: 6 },
        scale: { start: 2, end: 0 },
        tint: [0xffffff, 0xa8dcff],
        blendMode: 'ADD',
        frequency: 50,
        emitting: false,
      })
      .setDepth(DEPTH.ambient);

    this.petals = scene.add
      .particles(0, 0, 'dot', {
        emitZone: { type: 'random', source: zone(null) },
        lifespan: { min: 3500, max: 6000 },
        speedX: { min: 10, max: 35 },
        speedY: { min: 6, max: 22 },
        rotate: { min: 0, max: 360 },
        scale: { min: 0.5, max: 0.9 },
        tint: [0xff8ad8, 0xffc4ef, 0xffffff, 0xffe14f],
        alpha: { onEmit: () => 0, onUpdate: (p, k, t) => Math.sin(t * Math.PI) * 0.9 },
        frequency: 110,
        emitting: false,
      })
      .setDepth(DEPTH.fx - 1);

    this.fireworks = scene.add
      .particles(0, 0, 'dot', {
        lifespan: { min: 900, max: 1600 },
        speed: { min: 80, max: 260 },
        gravityY: 120,
        scale: { start: 1.2, end: 0 },
        alpha: { start: 1, end: 0 },
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.fx + 5);
  }

  setLevel(level) {
    this.level = level;
    if (level >= 1) this.fireflies.start();
    if (level >= 2) this.water.start();
    if (level >= 3) this.petals.start();
    // The void dust fades as the world fills in
    this.dust.frequency = 60 + level * 60;
  }

  firework(x, y) {
    const color = Phaser.Utils.Array.GetRandom(PIXEL_COLORS);
    this.fireworks.setParticleTint(color);
    this.fireworks.explode(40, x, y);
  }

  randomWorldPoint() {
    return { x: 100 + Math.random() * (WORLD_W - 200), y: 100 + Math.random() * (WORLD_H - 200) };
  }
}
