// Pooled visuals for server-controlled enemies (Chaser, Glitch, Null King).

import { DEPTH, PIXEL_COLORS, sortDepth } from '../config.js';

const KINDS = [
  { key: 'chaser', color: 0xff3355, glow: 1.7, scale: 1 },
  { key: 'glitch', color: 0xb04bff, glow: 1.7, scale: 1 },
  { key: 'destroyer', color: 0xff2a6d, glow: 4.2, scale: 1.45 }, // the Null King reuses the large sprite
];

export class NetEnemyView {
  constructor(scene) {
    this.scene = scene;
    this.view = scene.add.image(0, 0, 'chaser');
    this.glow = scene.add.image(0, 0, 'glow').setBlendMode('ADD');
    this.shadow = scene.add.image(0, 0, 'shadow').setDepth(DEPTH.collectible - 1);
    this.stars = [0, 1, 2].map(() => scene.add.image(0, 0, 'star').setScale(0.6).setTint(0xfff27a).setDepth(DEPTH.fx));
    this.orbit = [];
    this.time = 0;
  }

  reset(kind) {
    const k = KINDS[kind];
    this.kind = kind;
    this.k = k;
    this.time = Math.random() * 5;
    this.view.setTexture(k.key).setVisible(true).setScale(0).setTint(kind === 2 ? 0xffffff : 0xffffff);
    if (kind === 2) this.view.setTint(0xc98bff);
    this.glow.setTint(k.color).setScale(k.glow).setVisible(true);
    this.shadow.setScale(kind === 2 ? 3.4 : 1, kind === 2 ? 1.8 : 1).setVisible(true);
    this.scene.tweens.add({ targets: this.view, scale: k.scale, duration: 450, ease: 'Back.easeOut' });
    return this;
  }

  hide() {
    this.scene.tweens.killTweensOf(this.view);
    [this.view, this.glow, this.shadow, ...this.stars].forEach((o) => o.setVisible(false));
    this.orbit.forEach((o) => o.destroy());
    this.orbit = [];
  }

  update(dt, x, y, vx, flags, extra) {
    this.time += dt;
    const v = this.view;
    const stunned = (flags & 2) !== 0;
    const resting = (flags & 4) !== 0;
    const charging = (flags & 8) !== 0;
    const exposed = (flags & 16) !== 0;
    let ox = 0;
    if (this.kind === 1 && Math.random() < 0.25) ox = (Math.random() - 0.5) * 3;
    if (charging) ox = (Math.random() - 0.5) * (this.kind === 2 ? 6 : 3);
    v.setPosition(x + ox, y + (resting ? Math.sin(this.time * 4) * 1.5 : 0)).setDepth(sortDepth(y));
    if (Math.abs(vx) > 5) v.setFlipX(vx < 0);
    if (this.kind === 2 && !this.scene.tweens.isTweening(v)) {
      const b = 1 + Math.sin(this.time * 2.4) * 0.04;
      v.setScale(this.k.scale * b, this.k.scale * (2 - b));
    }
    if (stunned) v.setTint(0x8899bb);
    else if (exposed) v.setTint(Math.floor(this.time * 8) % 2 ? 0xffffff : 0xffe14f);
    else if (charging) v.setTint(Math.random() < 0.5 ? 0xffffff : 0xff6bff);
    else v.setTint(this.kind === 2 ? 0xc98bff : 0xffffff);

    const r = this.kind === 2 ? 30 : 10;
    this.shadow.setPosition(x, y + r + 2);
    this.glow
      .setPosition(x, y)
      .setDepth(v.depth - 0.01)
      .setAlpha((stunned || resting ? 0.2 : exposed ? 0.9 : 0.45) + Math.sin(this.time * 5) * 0.1);
    this.stars.forEach((s, i) => {
      s.setVisible(stunned);
      if (!stunned) return;
      const a = this.time * 6 + (i / 3) * Math.PI * 2;
      s.setPosition(x + Math.cos(a) * r * 1.3, y - r - 6 + Math.sin(a) * 4);
    });

    // Chasers show the pixels they stole
    const stolen = this.kind === 0 ? extra : 0;
    while (this.orbit.length < stolen) {
      this.orbit.push(this.scene.add.image(x, y, 'px').setScale(0.6).setDepth(DEPTH.trail).setTint(PIXEL_COLORS[this.orbit.length % PIXEL_COLORS.length]));
    }
    while (this.orbit.length > stolen) this.orbit.pop().destroy();
    this.orbit.forEach((o, i) => {
      const a = this.time * 3 + (i / this.orbit.length) * Math.PI * 2;
      o.setPosition(x + Math.cos(a) * 20, y - 4 + Math.sin(a) * 10);
    });
  }
}
