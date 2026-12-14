// Animated backdrop behind the main menu: a partly restored world drifting by.

import Phaser from 'phaser';
import { WORLD_W, WORLD_H, CENTER_X, CENTER_Y } from '../config.js';
import { WorldMap } from '../world/WorldMap.js';
import { Decorations } from '../world/Decorations.js';
import { Reconstruction } from '../world/Reconstruction.js';
import { Ambient } from '../world/Ambient.js';
import { CoreZone } from '../world/CoreZone.js';
import { Collectibles } from '../systems/Collectibles.js';
import { audio } from '../core/Audio.js';
import { fitZoom } from './camera.js';

const NO_PLAYER = { x: -99999, y: -99999, alive: false, capacityLeft: 0 };

export class MenuScene extends Phaser.Scene {
  constructor() {
    super('Menu');
  }

  create() {
    this.physics.world.setBounds(0, 0, WORLD_W, WORLD_H);
    const map = new WorldMap(Math.floor(Math.random() * 1e6));
    this.decor = new Decorations(this, map);
    this.recon = new Reconstruction(this, map, this.decor);
    this.recon.restoreNext(Math.floor(map.count * 0.42), false);
    this.recon.level = 2;
    this.decor.revealAll(2, this.recon.state);
    this.ambient = new Ambient(this, map, this.recon);
    this.ambient.setLevel(3);
    this.core = new CoreZone(this);
    this.core.setProgress(0.42, 2);
    this.pixels = new Collectibles(this, map);
    for (let i = 0; i < 60; i++) this.pixels.spawnRandom(0.5);
    this.t = 0;

    const cam = this.cameras.main;
    cam.setBackgroundColor('#080a12');
    cam.setRoundPixels(true);
    this.applyZoom();
    this.scale.on('resize', this.applyZoom, this);
    this.events.once('shutdown', () => this.scale.off('resize', this.applyZoom, this));
    audio.setMode('menu');
    audio.setProgress(0.5, 1);
  }

  applyZoom() {
    this.cameras.main.setZoom(fitZoom(this.scale.width, this.scale.height) * 0.85);
  }

  update(time, delta) {
    const dt = Math.min(delta / 1000, 0.05);
    this.t += dt;
    const r = 260;
    this.cameras.main.centerOn(CENTER_X + Math.cos(this.t * 0.06) * r * 1.4, CENTER_Y + Math.sin(this.t * 0.06) * r);
    this.recon.update();
    this.core.update(dt, false);
    this.pixels.update(dt, NO_PLAYER, 0, [], 0, false);
  }
}
