// The restoration zone at the centre of the world: where pixels are deposited.
// Its visuals grow with reconstruction progress.

import Phaser from 'phaser';
import { CENTER_X, CENTER_Y, ZONE_RADIUS, DEPTH, PIXEL_COLORS, sortDepth } from '../config.js';

export class CoreZone {
  constructor(scene, x = CENTER_X, y = CENTER_Y) {
    this.scene = scene;
    this.x = x;
    this.y = y;
    this.radius = ZONE_RADIUS;
    this.progress = 0;
    this.time = 0;

    // The dashed ring is drawn once and rotated; the inner pulse ring and the
    // progress arc are redrawn only when their values change (cheap per frame).
    if (!scene.textures.exists('zone_ring_dark')) CoreZone.bakeTextures(scene, this.radius);
    this.ringDark = scene.add.image(x, y, 'zone_ring_dark').setDepth(DEPTH.zone).setAlpha(0.55);
    this.ringLit = scene.add.image(x, y, 'zone_ring_lit').setDepth(DEPTH.zone);
    this.innerRing = scene.add.image(x, y, 'zone_ring_inner').setDepth(DEPTH.zone);
    this.progGfx = scene.add.graphics({ x, y }).setDepth(DEPTH.zone);
    this.drawnProgress = -1;
    this.aura = scene.add.image(this.x, this.y, 'softglow').setTint(0x3ef6ff).setBlendMode('ADD').setScale(2.6).setAlpha(0.35).setDepth(DEPTH.zone);

    this.beam = scene.add
      .image(this.x, this.y - 18, 'beam')
      .setOrigin(0.5, 1)
      .setTint(0x9ffcff)
      .setBlendMode('ADD')
      .setScale(1.2, 0)
      .setAlpha(0.7)
      .setDepth(sortDepth(this.y) + 0.5);

    this.coreGlow = scene.add.image(this.x, this.y - 26, 'glow').setTint(0x3ef6ff).setBlendMode('ADD').setScale(2).setDepth(sortDepth(this.y) - 0.1);
    this.core = scene.add.image(this.x, this.y + 2, 'core').setOrigin(0.5, 1).setDepth(sortDepth(this.y));
    this.core.setAlpha(0.65);

    // Orbiting pixels: one per ~4% of progress
    this.orbiters = [];
    for (let i = 0; i < 25; i++) {
      const o = scene.add
        .image(this.x, this.y, 'dot')
        .setTint(PIXEL_COLORS[i % PIXEL_COLORS.length])
        .setBlendMode('ADD')
        .setVisible(false)
        .setDepth(sortDepth(this.y) + 0.2);
      this.orbiters.push(o);
    }

    this.burst = scene.add
      .particles(0, 0, 'dot', {
        lifespan: 700,
        speed: { min: 60, max: 220 },
        scale: { start: 1.4, end: 0 },
        alpha: { start: 1, end: 0 },
        tint: PIXEL_COLORS,
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.fx);
  }

  // Draw the static ring parts once into textures (rotating images are far
  // cheaper to render than re-tessellated Graphics arcs every frame).
  static bakeTextures(scene, radius) {
    const size = (radius + 8) * 2;
    const c = size / 2;
    const segs = 28;
    const g = scene.make.graphics({ x: 0, y: 0 }, false);
    for (const [key, w, col] of [['zone_ring_dark', 7, 0x05060c], ['zone_ring_lit', 3, 0x3ef6ff]]) {
      g.clear();
      g.lineStyle(w, col, 1);
      for (let i = 0; i < segs; i += 2) {
        const a0 = (i / segs) * Math.PI * 2;
        g.beginPath();
        g.arc(c, c, radius, a0, a0 + (Math.PI * 2) / segs);
        g.strokePath();
      }
      g.generateTexture(key, size, size);
    }
    g.clear();
    g.lineStyle(1, 0x9ffcff, 1).strokeCircle(c, c, radius - 8);
    g.generateTexture('zone_ring_inner', size, size);
    g.destroy();
  }

  contains(x, y) {
    return Phaser.Math.Distance.Between(x, y, this.x, this.y) < this.radius;
  }

  setProgress(p, level) {
    this.progress = p;
    const visible = Math.floor(p * 25);
    this.orbiters.forEach((o, i) => o.setVisible(i < visible));
    this.core.setAlpha(0.65 + p * 0.35);
    if (level >= 3 && this.beam.scaleY < 0.1) {
      this.scene.tweens.add({ targets: this.beam, scaleY: 2.2, duration: 1600, ease: 'Cubic.easeOut' });
    }
  }

  pulse(color = 0x3ef6ff) {
    this.burst.explode(14, this.x, this.y - 26);
    this.scene.tweens.add({ targets: this.coreGlow, scale: { from: 3.4, to: 2 }, duration: 380, ease: 'Quad.easeOut' });
    this.coreGlow.setTint(color);
  }

  update(dt, playerInside) {
    this.time += dt;
    const t = this.time;
    const pulse = playerInside ? 1 : 0.55 + Math.sin(t * 2.2) * 0.15;
    const rot = t * 0.4;
    this.ringDark.rotation = rot;
    this.ringLit.rotation = rot;
    this.ringLit.setAlpha(Math.min(1, 0.75 * pulse + 0.2));
    this.innerRing.setAlpha(0.35 * pulse).setScale((this.radius - 8 + Math.sin(t * 3) * 2) / (this.radius - 8));
    const prog = Math.round(this.progress * 400) / 400;
    if (prog !== this.drawnProgress) {
      this.drawnProgress = prog;
      const g = this.progGfx;
      g.clear();
      if (prog > 0) {
        for (const [w, col, a] of [[7, 0x05060c, 0.5], [4, 0xffffff, 0.9]]) {
          g.lineStyle(w, col, a);
          g.beginPath();
          g.arc(0, 0, this.radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
          g.strokePath();
        }
      }
    }

    this.aura.setAlpha(0.22 + pulse * 0.2 + this.progress * 0.2);
    this.coreGlow.setScale(this.coreGlow.scale + (2 + Math.sin(t * 3) * 0.2 - this.coreGlow.scale) * 0.05);
    this.core.y = this.y + 2 + Math.sin(t * 1.6) * 2;
    this.orbiters.forEach((o, i) => {
      if (!o.visible) return;
      const a = t * (0.8 + (i % 3) * 0.25) + (i / 25) * Math.PI * 2;
      const r = 26 + (i % 4) * 9;
      o.setPosition(this.x + Math.cos(a) * r, this.y - 24 + Math.sin(a) * r * 0.45);
    });
    if (this.beam.scaleY > 0) this.beam.setAlpha(0.45 + Math.sin(t * 2) * 0.15);
  }
}
