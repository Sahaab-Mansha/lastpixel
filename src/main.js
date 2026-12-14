// Entry point: boots Phaser, the DOM interface and the app state machine
// (menu -> playing <-> paused -> game over / victory; menu -> lobby -> mp -> mpend).

import Phaser from 'phaser';
import { BootScene } from './scenes/BootScene.js';
import { MenuScene } from './scenes/MenuScene.js';
import { GameScene } from './scenes/GameScene.js';
import { TeamUpScene } from './scenes/TeamUpScene.js';
import { RivalScene } from './scenes/RivalScene.js';
import { OpenWorldScene } from './scenes/OpenWorldScene.js';
import { net } from './net/NetClient.js';
import { UI } from './ui/UI.js';
import { Minimap } from './ui/Minimap.js';
import { TouchControls } from './ui/TouchControls.js';
import { bus, EV } from './core/Events.js';
import { audio } from './core/Audio.js';
import { store } from './core/Storage.js';
import { Platform } from './core/Platform.js';
import { initNative } from './core/Native.js';
import { RES } from './scenes/camera.js';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#080A12',
  pixelArt: true,
  roundPixels: true,
  banner: false,
  // Drawn at device resolution, shown at page size (see scenes/camera.js)
  scale: {
    mode: Phaser.Scale.NONE,
    width: Math.round(window.innerWidth * RES),
    height: Math.round(window.innerHeight * RES),
    zoom: 1 / RES,
  },
  physics: { default: 'arcade', arcade: { debug: false } },
  input: { activePointers: 3 },
  fps: { target: 60 },
  scene: [BootScene, MenuScene, GameScene, TeamUpScene, RivalScene, OpenWorldScene],
});

const MP_SCENES = ['TeamUp', 'Rival', 'OpenWorld'];

// Follow the window size (rotation, resizing, the phone keyboard)
const fitCanvas = () => game.scale.resize(Math.round(window.innerWidth * RES), Math.round(window.innerHeight * RES));
window.addEventListener('resize', fitCanvas);
const touch = new TouchControls();
const minimap = new Minimap(document.getElementById('minimap'));
game.registry.set('touch', touch);

let state = 'menu'; // menu | playing | paused | ended | mp | mpend

const gameScene = () => game.scene.getScene('Game');

const app = {
  start() {
    audio.unlock();
    audio.startMusic('game');
    audio.setDucked(false);
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    ui.clearBanners();
    ui.show(null);
    ui.setPlaying(true);
    touch.show(TouchControls.isTouchDevice());
    if (game.scene.isActive('Menu') || game.scene.isPaused('Menu')) game.scene.stop('Menu');
    const gs = gameScene();
    gs.events.once('create', () => {
      minimap.attach(gs);
      state = 'playing';
    });
    if (game.scene.isActive('Game') || game.scene.isPaused('Game')) {
      gs.scene.restart();
    } else {
      game.scene.start('Game');
    }
  },

  pause() {
    if (state === 'mp') {
      // Online matches cannot be paused: show the in-match menu instead
      if (ui.current === null) ui.show('mpmenu');
      return;
    }
    if (state !== 'playing') return;
    const gs = gameScene();
    if (!gs || gs.stateName !== 'playing') return;
    state = 'paused';
    gs.cameras.main.resetFX();
    game.scene.pause('Game');
    audio.setDucked(true);
    touch.release();
    Platform.gameplayStop();
    ui.show('pause');
  },

  resume() {
    if (state !== 'paused') return;
    state = 'playing';
    ui.show(null);
    audio.setDucked(false);
    const gs = gameScene();
    gs.inputSys.reset();
    game.scene.resume('Game');
    Platform.gameplayStart();
  },

  menu() {
    state = 'menu';
    minimap.detach();
    ui.clearBanners();
    ui.setPlaying(false);
    touch.show(false);
    if (game.scene.isActive('Game') || game.scene.isPaused('Game')) game.scene.stop('Game');
    Platform.gameplayStop();
    audio.setDucked(false);
    audio.setMode('menu');
    audio.setProgress(0.5, 1);
    game.scene.start('Menu');
    ui.show('menu');
  },

  // ------------------------------------------------------------ Team Up
  startTeamUp(startMsg) {
    audio.unlock();
    audio.startMusic('game');
    audio.setDucked(false);
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    ui.clearBanners();
    ui.show(null);
    ui.setPlaying(true);
    touch.show(TouchControls.isTouchDevice());
    MP_SCENES.concat('Menu', 'Game').forEach((k) => (game.scene.isActive(k) || game.scene.isPaused(k)) && game.scene.stop(k));
    const key = { rival: 'Rival', openworld: 'OpenWorld' }[startMsg.mode] || 'TeamUp';
    const ts = game.scene.getScene(key);
    ts.events.once('create', () => minimap.attach(ts));
    game.scene.start(key, { net, start: startMsg });
    state = 'mp';
  },

  stopTeamUp() {
    minimap.detach();
    touch.show(false);
    ui.setPlaying(false);
    ui.clearBanners();
    MP_SCENES.forEach((k) => game.scene.isActive(k) && game.scene.stop(k));
    audio.setDucked(false);
    audio.setMode('menu');
    if (!game.scene.isActive('Menu')) game.scene.start('Menu');
  },

  mpLobby() {
    this.stopTeamUp();
    state = 'menu';
    ui.show('lobby');
    ui.teamUp.render();
  },

  mpLeave() {
    if (state === 'mp' || state === 'mpend' || state === 'reconnect') this.stopTeamUp();
    net.leave();
    state = 'menu';
    ui.show('lobby');
    ui.teamUp.render();
  },

  skinChanged(skin) {
    const running = game.scene.isActive('Game') || game.scene.isPaused('Game');
    if (running && gameScene().player) gameScene().setSkin(skin);
  },

  dashCharge(p) {
    if (touch.active) touch.setDashCharge(p);
  },
};

const ui = new UI(app);

bus.on(EV.GAME_OVER, (sum) => {
  state = 'ended';
  touch.show(false);
  ui.showGameOver(sum);
});
net.on('start', (msg) => app.startTeamUp(msg));
bus.on('teamup-end', (sum) => {
  if (state !== 'mp') return;
  state = 'mpend';
  touch.show(false);
  ui.setPlaying(false);
  ui.clearBanners();
  ui.teamUp.showEnd(sum);
  ui.show('teamend');
});
// Open World: a lost connection retries and rejoins the same room (the server
// holds the seat for a while). Other modes go back to the lobby.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RECONNECT_TRIES = 10;
async function reconnectWorld(roomId) {
  app.stopTeamUp();
  state = 'reconnect';
  ui.show('reconnect');
  const text = document.getElementById('reconnect-text');
  for (let attempt = 1; attempt <= RECONNECT_TRIES && state === 'reconnect'; attempt++) {
    text.textContent = `Connection lost · attempt ${attempt} of ${RECONNECT_TRIES} · your seat is held for a short while`;
    try {
      await net.connect(net.name);
      if (state !== 'reconnect') return;
      const res = await new Promise((resolve) => {
        const done = (v) => {
          net.off('start', ok);
          net.off('error', bad);
          clearTimeout(t);
          resolve(v);
        };
        const ok = () => done({ ok: true });
        const bad = (m) => done({ error: m.msg });
        const t = setTimeout(() => done({ error: null }), 5000);
        net.once('start', ok);
        net.once('error', bad);
        net.send({ t: 'rejoin', room: roomId });
      });
      if (res.ok) return; // the 'start' handler restarts the scene
      if (res.error) {
        state = 'menu';
        ui.show('lobby');
        ui.teamUp.render();
        ui.teamUp.status(`Could not rejoin: ${res.error}`);
        return;
      }
    } catch {
      // server not reachable yet: try again
    }
    await sleep(Math.min(1000 * attempt, 3000));
  }
  if (state === 'reconnect') {
    state = 'menu';
    ui.show('lobby');
    ui.teamUp.render();
    ui.teamUp.status('Could not reconnect to the server. Your ground is saved; press PLAY or JOIN FRIEND to come back.');
  }
}

net.on('disconnect', () => {
  if (state === 'mp' && net.lastWorld) {
    reconnectWorld(net.lastWorld);
    return;
  }
  if (state === 'mp' || state === 'mpend') {
    app.stopTeamUp();
    state = 'menu';
    ui.show('lobby');
    ui.teamUp.render();
    ui.teamUp.status('Lost connection to the server');
  }
});

bus.on(EV.VICTORY, (sum) => {
  state = 'ended';
  touch.show(false);
  ui.showVictory(sum);
});

// Minimap refresh (10 fps is plenty)
setInterval(() => {
  if (state === 'playing' || state === 'mp') minimap.draw();
}, 100);

// Pause when the tab or window loses focus
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    app.pause();
    audio.suspend();
  } else {
    audio.resume();
  }
});
window.addEventListener('blur', () => state === 'playing' && app.pause());

// Start music on the first interaction anywhere (browser autoplay policy)
const firstGesture = () => {
  audio.unlock();
  audio.startMusic(state === 'menu' ? 'menu' : 'game');
  window.removeEventListener('pointerdown', firstGesture);
  window.removeEventListener('keydown', firstGesture);
};
window.addEventListener('pointerdown', firstGesture);
window.addEventListener('keydown', firstGesture);

// Prevent page scrolling / zoom gestures inside the game frame
window.addEventListener('keydown', (e) => {
  if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && e.target === document.body) e.preventDefault();
});
document.addEventListener('gesturestart', (e) => e.preventDefault());

Platform.init();
ui.show('menu');
initNative({ getState: () => state, ui, toast: (text) => bus.emit(EV.TOAST, { title: 'THE LAST PIXEL', text }) });

// Exposed for automated tests and debugging in the console.
window.__lastPixel = { game, app, store, net, get state() { return state; } };
