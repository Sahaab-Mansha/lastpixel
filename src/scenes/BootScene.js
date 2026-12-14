// Boot: generate all procedural textures, then show the menu backdrop.

import Phaser from 'phaser';
import { generateTextures } from '../gfx/Textures.js';
import { Platform } from '../core/Platform.js';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  create() {
    Platform.loadingStart();
    generateTextures(this);
    Platform.loadingStop();
    this.game.events.emit('booted');
    this.scene.start('Menu');
  }
}
