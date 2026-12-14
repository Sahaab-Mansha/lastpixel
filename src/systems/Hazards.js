// Danger zones created by the Destroyer: telegraphed, then active, then fading.

import Phaser from 'phaser';
import { DEPTH, WORLD_W, WORLD_H } from '../config.js';

const WARN = 1.35;
const ACTIVE = 4.5;
const FADE = 0.5;

export class Hazards {
  constructor(scene, onErupt) {
    this.scene = scene;
    this.onErupt = onErupt;
    this.list = [];
    this.gfx = scene.add.graphics().setDepth(DEPTH.hazard);
    this.time = 0;
  }

  add(x, y, r) {
    x = Phaser.Math.Clamp(x, r * 0.5, WORLD_W - r * 0.5);
    y = Phaser.Math.Clamp(y, r * 0.5, WORLD_H - r * 0.5);
    this.list.push({ x, y, r, t: 0, phase: 'warn', erupted: false });
  }

  update(dt) {
    this.time += dt;
    const g = this.gfx;
    g.clear();
    for (let n = this.list.length - 1; n >= 0; n--) {
      const h = this.list[n];
      h.t += dt;
      if (h.phase === 'warn' && h.t >= WARN) {
        h.phase = 'active';
        h.t = 0;
        this.onErupt(h);
      } else if (h.phase === 'active' && h.t >= ACTIVE) {
        h.phase = 'fade';
        h.t = 0;
      } else if (h.phase === 'fade' && h.t >= FADE) {
        this.list.splice(n, 1);
        continue;
      }
      this.draw(g, h);
    }
  }

  draw(g, h) {
    if (h.phase === 'warn') {
      const k = h.t / WARN;
      const blink = Math.floor(h.t * (6 + k * 10)) % 2 === 0;
      g.fillStyle(0x2a0010, 0.25);
      g.fillCircle(h.x, h.y, h.r);
      g.fillStyle(0xff2a6d, 0.15 + k * 0.3);
      g.fillCircle(h.x, h.y, h.r * k);
      g.lineStyle(5, 0x05060c, 0.5);
      g.strokeCircle(h.x, h.y, h.r);
      g.lineStyle(3, blink ? 0xffe14f : 0xff2a6d, 0.95);
      g.strokeCircle(h.x, h.y, h.r);
      g.lineStyle(2, 0xffe14f, 0.8);
      const c = 8;
      g.lineBetween(h.x - c, h.y, h.x + c, h.y);
      g.lineBetween(h.x, h.y - c, h.x, h.y + c);
      return;
    }
    const a = h.phase === 'fade' ? 1 - h.t / FADE : 1;
    g.fillStyle(0x3a0518, 0.75 * a);
    g.fillCircle(h.x, h.y, h.r);
    g.fillStyle(0xff2a6d, 0.25 * a);
    g.fillCircle(h.x, h.y, h.r * (0.85 + Math.sin(this.time * 10) * 0.05));
    g.lineStyle(3, 0xff2a6d, 0.9 * a);
    g.strokeCircle(h.x, h.y, h.r);
    // crackling pixels
    for (let i = 0; i < 10; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * h.r * 0.9;
      g.fillStyle(Math.random() < 0.5 ? 0xff2a6d : 0xffe14f, a);
      g.fillRect(Math.round(h.x + Math.cos(ang) * rr), Math.round(h.y + Math.sin(ang) * rr), 4, 4);
    }
  }

  // Multiplayer: draw hazards whose state comes from the server.
  render(list, dt) {
    this.time += dt;
    this.gfx.clear();
    for (const h of list) this.draw(this.gfx, h);
  }

  clear() {
    this.list = [];
    this.gfx.clear();
  }
}
