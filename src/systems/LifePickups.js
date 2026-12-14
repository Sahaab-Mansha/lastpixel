// Rare heart pickups: while the player is missing a life, a heart appears
// somewhere away from them every so often and fades out if ignored.

import Phaser from 'phaser';
import { DEPTH, WORLD_W, WORLD_H, PLAYER } from '../config.js';

const LIFETIME = 22;

export class LifePickups {
  constructor(scene, map) {
    this.scene = scene;
    this.map = map;
    this.timer = 40;
    this.heart = null;
  }

  update(dt, player) {
    if (this.heart) {
      const h = this.heart;
      h.age += dt;
      const bob = Math.sin(h.age * 4) * 3;
      h.sprite.setY(h.y + bob);
      h.glow.setY(h.y + bob).setAlpha(0.5 + Math.sin(h.age * 6) * 0.15);
      // Blink during the last seconds
      const fading = h.age > LIFETIME - 5;
      h.sprite.setVisible(!fading || Math.floor(h.age * 8) % 2 === 0);
      if (h.age > LIFETIME) this.remove();
      else if (player.alive && Phaser.Math.Distance.Between(player.x, player.y, h.x, h.y) < 24) {
        this.remove();
        return true;
      }
      return false;
    }
    if (player.lives >= PLAYER.lives) return false;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 35 + Math.random() * 20;
      this.spawn(player);
    }
    return false;
  }

  spawn(player) {
    for (let k = 0; k < 20; k++) {
      const a = Math.random() * Math.PI * 2;
      const d = 300 + Math.random() * 350;
      const x = Phaser.Math.Clamp(player.x + Math.cos(a) * d, 60, WORLD_W - 60);
      const y = Phaser.Math.Clamp(player.y + Math.sin(a) * d, 60, WORLD_H - 60);
      if (!this.map.isFree(x, y)) continue;
      const glow = this.scene.add.image(x, y, 'glow').setTint(0xff3355).setBlendMode('ADD').setScale(1.8).setDepth(DEPTH.collectible);
      const sprite = this.scene.add.image(x, y, 'heart').setDepth(DEPTH.collectible + 1).setScale(0);
      this.scene.tweens.add({ targets: sprite, scale: 1, duration: 400, ease: 'Back.easeOut' });
      this.heart = { x, y, sprite, glow, age: 0 };
      return;
    }
  }

  remove() {
    if (!this.heart) return;
    this.heart.sprite.destroy();
    this.heart.glow.destroy();
    this.heart = null;
  }

  get position() {
    return this.heart ? { x: this.heart.x, y: this.heart.y } : null;
  }
}
