import Phaser from 'phaser';

// Shared event bus between the Phaser game and the DOM interface.
export const bus = new Phaser.Events.EventEmitter();

export const EV = {
  HUD: 'hud', // partial HUD state object
  BANNER: 'banner', // { title, sub, color }
  TOAST: 'toast', // { title, text }
  MILESTONE: 'milestone', // level 1..4
  GAME_OVER: 'gameover', // summary
  VICTORY: 'victory', // summary
  TILE: 'tile', // (index, state)
  DAMAGE: 'damage',
};
