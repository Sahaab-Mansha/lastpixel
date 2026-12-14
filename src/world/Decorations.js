// Environmental details that grow on restored tiles: vegetation, houses,
// towers, lamps, crystals and the ruins that turn back into pillars.

import { TILE, CENTER_X, CENTER_Y, sortDepth } from '../config.js';

const RESTORED = 1;

export class Decorations {
  constructor(scene, map) {
    this.scene = scene;
    this.map = map;
    this.level = 0;
    this.byTile = new Map();
    this.items = map.decor.map((d) => {
      const sprite = scene.add.image(d.x, d.y, d.key).setOrigin(0.5, 1).setDepth(sortDepth(d.y)).setVisible(false);
      let glow = null;
      if (d.glow) {
        glow = scene.add
          .image(d.x, d.y - sprite.height * 0.8, 'glow')
          .setTint(d.glow)
          .setBlendMode('ADD')
          .setScale(d.key === 'lamp' ? 1.6 : 1.1)
          .setAlpha(0)
          .setDepth(sortDepth(d.y) + 0.01)
          .setVisible(false);
      }
      const item = { ...d, sprite, glow, shown: false };
      if (!this.byTile.has(d.idx)) this.byTile.set(d.idx, []);
      this.byTile.get(d.idx).push(item);
      return item;
    });

    // Ruins with static collision bodies
    this.solids = scene.physics.add.staticGroup();
    this.ruins = map.ruins.map((r) => {
      const x = r.tx * TILE + TILE / 2;
      const y = r.ty * TILE + TILE - 2;
      const sprite = scene.add.image(x, y, `ruin_${r.variant}`).setOrigin(0.5, 1).setDepth(sortDepth(y));
      const body = scene.add.zone(x, y - 10, 26, 18);
      this.solids.add(body);
      const item = { ...r, sprite, restored: false };
      if (!this.byTile.has(r.idx)) this.byTile.set(r.idx, []);
      this.byTile.get(r.idx).push(item);
      return item;
    });
  }

  show(item, delay = 0) {
    if (item.shown) return;
    item.shown = true;
    const { sprite, glow } = item;
    this.scene.tweens.killTweensOf(sprite);
    sprite.setVisible(true).setScale(0, 0).setAlpha(1);
    this.scene.tweens.add({ targets: sprite, scaleX: 1, scaleY: 1, duration: 420, delay, ease: 'Back.easeOut' });
    if (glow) {
      glow.setVisible(true);
      this.scene.tweens.killTweensOf(glow);
      this.scene.tweens.add({ targets: glow, alpha: 0.55, duration: 500, delay: delay + 200 });
      this.scene.tweens.add({
        targets: glow,
        alpha: { from: 0.55, to: 0.25 },
        duration: 1200 + Math.random() * 800,
        yoyo: true,
        repeat: -1,
        delay: delay + 800,
        ease: 'Sine.easeInOut',
      });
    }
    // Trees and plants sway gently
    if (/tree|pine|flowers|bush/.test(item.key)) {
      this.scene.tweens.add({
        targets: sprite,
        scaleY: { from: 1, to: 1.05 },
        duration: 1400 + Math.random() * 900,
        yoyo: true,
        repeat: -1,
        delay: delay + 450,
        ease: 'Sine.easeInOut',
      });
    }
  }

  hide(item) {
    if (!item.shown) return;
    item.shown = false;
    this.scene.tweens.killTweensOf(item.sprite);
    this.scene.tweens.add({
      targets: item.sprite,
      scaleX: 0,
      scaleY: 0,
      duration: 200,
      onComplete: () => !item.shown && item.sprite.setVisible(false),
    });
    if (item.glow) {
      this.scene.tweens.killTweensOf(item.glow);
      item.glow.setVisible(false).setAlpha(0);
    }
  }

  setRuin(item, restored, animate = true) {
    if (item.restored === restored) return;
    item.restored = restored;
    const s = item.sprite;
    s.setTexture(restored ? `pillar_${item.gem}` : `ruin_${item.variant}`);
    if (animate) {
      this.scene.tweens.killTweensOf(s);
      s.setScale(1.3, 0.6);
      this.scene.tweens.add({ targets: s, scaleX: 1, scaleY: 1, duration: 380, ease: 'Back.easeOut' });
    }
  }

  // Called when a tile has been drawn in a new state.
  onTileState(idx, state, level) {
    const list = this.byTile.get(idx);
    if (!list) return;
    for (const item of list) {
      if (item.sprite && item.level === undefined) {
        this.setRuin(item, state === RESTORED);
        continue;
      }
      if (state === RESTORED && item.level <= level) this.show(item);
      else if (state !== RESTORED) this.hide(item);
    }
  }

  // A milestone was reached: reveal its decorations in a wave from the centre.
  setLevel(level, tileState) {
    this.level = level;
    for (const item of this.items) {
      if (item.level !== level || tileState[item.idx] !== RESTORED) continue;
      const d = Math.hypot(item.x - CENTER_X, item.y - CENTER_Y);
      this.show(item, d * 0.9);
    }
  }

  // Instant reveal for the menu backdrop
  revealAll(level, tileState) {
    this.level = level;
    for (const item of this.items) {
      if (tileState[item.idx] === RESTORED && item.level <= level) this.show(item, Math.random() * 400);
    }
    for (const r of this.ruins) this.setRuin(r, tileState[r.idx] === RESTORED, false);
  }
}
