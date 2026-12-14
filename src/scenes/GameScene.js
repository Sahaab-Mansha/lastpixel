// Gameplay scene: wires player, enemies, collectibles and the reconstruction
// system together and drives the run's state machine.

import Phaser from 'phaser';
import {
  WORLD_W,
  WORLD_H,
  CENTER_X,
  CENTER_Y,
  PLAYER,
  SCORE,
  SKINS,
  DEPTH,
  PIXEL_COLORS,
  COLORS,
  MILESTONES,
  DEFAULT_SETUP,
  POWERS,
  DASH_DROP,
  ZONE_RADIUS,
} from '../config.js';
import { bus, EV } from '../core/Events.js';
import { audio } from '../core/Audio.js';
import { store } from '../core/Storage.js';
import { Platform } from '../core/Platform.js';
import { WorldMap } from '../world/WorldMap.js';
import { Decorations } from '../world/Decorations.js';
import { Reconstruction } from '../world/Reconstruction.js';
import { Ambient } from '../world/Ambient.js';
import { CoreZone } from '../world/CoreZone.js';
import { Player } from '../entities/Player.js';
import { Collectibles } from '../systems/Collectibles.js';
import { Hazards } from '../systems/Hazards.js';
import { EnemyDirector } from '../systems/EnemyDirector.js';
import { InputSystem } from '../systems/Input.js';
import { RunState } from '../systems/RunState.js';
import { LifePickups } from '../systems/LifePickups.js';
import { HomePowers } from '../systems/HomePowers.js';
import { checkUnlocks, recordRun, addPixelsCollected } from '../systems/Achievements.js';
import { fitZoom, TEXT_RES } from './camera.js';

const MILESTONE_TEXT = {
  1: { title: '25% RESTORED', sub: 'Life returns to the land' },
  2: { title: '50% RESTORED', sub: 'Structures rise... something stirs' },
  3: { title: '75% RESTORED', sub: 'The core beacon awakens' },
};

const ENEMY_INTRO = {
  chaser: { title: 'CHASER', sub: 'Steals your pixels. DASH into it to stun!', color: '#ff3355' },
  glitch: { title: 'GLITCH', sub: 'Corrupts the world. Walk over purple tiles to repair', color: '#b04bff' },
  destroyer: { title: 'DESTROYER', sub: 'Unstoppable. Stay out of its red zones', color: '#ff2a6d' },
};

const NO_PLAYER = { x: -99999, y: -99999, alive: false, capacityLeft: 0 };

export class GameScene extends Phaser.Scene {
  constructor() {
    super('Game');
  }

  create() {
    this.stateName = 'playing';
    this._ctx = null; // the scene instance is reused on restart: drop the old run's references
    this.run = new RunState();
    this.setup = { ...DEFAULT_SETUP, ...(store.settings.setup || {}) };
    this.lastCountdown = null;
    this.depositTimer = 0;
    this.depositBatch = 0;
    this.inFlight = 0;
    this.collectCombo = 0;
    this.collectComboTimer = 0;
    this.seenKinds = new Set();
    this.hintCorruptShown = false;
    this.hudTimer = 0;
    this.wasDashReady = true;

    const skinId = store.isUnlocked(store.settings.skin) ? store.settings.skin : 'cyan';
    this.skin = SKINS.find((s) => s.id === skinId) || SKINS[0];

    this.physics.world.setBounds(0, 0, WORLD_W, WORLD_H);
    this.map = new WorldMap();
    this.decorations = new Decorations(this, this.map);
    this.recon = new Reconstruction(this, this.map, this.decorations);
    this.core = new CoreZone(this);
    this.ambient = new Ambient(this, this.map, this.recon);
    this.player = new Player(this, CENTER_X, CENTER_Y + 50, this.skin);
    this.collectibles = new Collectibles(this, this.map, this.setup.pixels);
    this.hazards = new Hazards(this, (h) => this.onHazardErupt(h));
    this.hearts = new LifePickups(this, this.map);
    this.powers = new HomePowers(this, this.core);
    this.powerHintShown = false;
    this.director = new EnemyDirector(this, {
      onWarn: (kind, x, y) => this.onEnemyWarn(kind, x, y),
      onSpawn: (e) => this.physics.add.collider(e.sprite, this.decorations.solids),
    }, this.setup.enemies);
    this.inputSys = new InputSystem(this, this.registry.get('touch'));

    this.physics.add.collider(this.player.sprite, this.decorations.solids);

    // The core plaza is restored from the start: a safe, colourful home base.
    let plaza = 0;
    for (let i = 0; i < this.map.count; i++) if (this.map.terrain[i] === 'plaza') plaza++;
    this.recon.restoreNext(plaza, false);
    this.collectibles.fill(0, this.player);

    this.fxBurst = this.add
      .particles(0, 0, 'dot', {
        lifespan: { min: 500, max: 1100 },
        speed: { min: 80, max: 300 },
        scale: { start: 1.3, end: 0 },
        alpha: { start: 1, end: 0 },
        tint: PIXEL_COLORS,
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.fx);
    this.monoFx = this.add
      .particles(0, 0, 'dot', {
        lifespan: { min: 500, max: 1100 },
        speed: { min: 60, max: 280 },
        scale: { start: 1.3, end: 0 },
        alpha: { start: 1, end: 0 },
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.fx);
    this.blinkFx = this.add
      .particles(0, 0, 'dot', {
        lifespan: 350,
        speed: { min: 30, max: 120 },
        scale: { start: 1, end: 0 },
        tint: [COLORS.purple, 0x00ffff, 0xff0055],
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.fx);
    this.flyPool = [];

    // Camera
    const cam = this.cameras.main;
    cam.setBounds(-200, -200, WORLD_W + 400, WORLD_H + 400);
    cam.setBackgroundColor('#080a12');
    cam.setRoundPixels(true);
    cam.startFollow(this.player.sprite, true, 0.12, 0.12);
    this.applyZoom();
    this.scale.on('resize', this.applyZoom, this);

    this.onMilestone = (level) => this.handleMilestone(level);
    bus.on(EV.MILESTONE, this.onMilestone);
    this.events.once('shutdown', () => this.cleanup());

    audio.setMode('game');
    audio.setProgress(this.recon.percent, 0);
    Platform.gameplayStart();
    this.pushHud(true);
  }

  applyZoom() {
    if (this.stateName === 'victory') return;
    this.cameras.main.setZoom(fitZoom(this.scale.width, this.scale.height));
  }

  cleanup() {
    // A run abandoned from the pause menu still counts towards records.
    if (this.stateName === 'playing') {
      recordRun(this.run, true);
      checkUnlocks(this.run);
    }
    bus.off(EV.MILESTONE, this.onMilestone);
    this.scale.off('resize', this.applyZoom, this);
    this.inputSys.destroy();
    this.director.destroy();
  }

  shake(duration, intensity) {
    if (store.settings.shake) this.cameras.main.shake(duration, intensity);
  }

  floatText(x, y, text, color = '#ffffff', size = 14) {
    const t = this.add
      .text(x, y, text, {
        fontFamily: '"Courier New", ui-monospace, monospace',
        fontStyle: 'bold',
        fontSize: `${size}px`,
        color,
        stroke: '#05060c',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setResolution(TEXT_RES)
      .setDepth(DEPTH.overlay);
    this.tweens.add({ targets: t, y: y - 36, alpha: { from: 1, to: 0 }, duration: 900, ease: 'Cubic.easeOut', onComplete: () => t.destroy() });
  }

  colorBurst(color, count, x, y) {
    this.monoFx.setParticleTint(color);
    this.monoFx.explode(count, x, y);
  }

  shockwave(x, y, color = 0x3ef6ff, scale = 6, duration = 700) {
    const r = this.add.image(x, y, 'ring').setTint(color).setBlendMode('ADD').setDepth(DEPTH.fx).setScale(0.1);
    this.tweens.add({ targets: r, scale, alpha: { from: 0.9, to: 0 }, duration, ease: 'Cubic.easeOut', onComplete: () => r.destroy() });
  }

  // ------------------------------------------------------------------ update

  update(time, delta) {
    const dt = Math.min(delta / 1000, 0.05);
    const player = this.player;

    if (this.stateName === 'playing') {
      this.run.time += dt;
      if (this.setup.time > 0) this.updateTimeLimit();
      if (this.stateName !== 'playing') return;
      this.inputSys.update(player);
      if (this.inputSys.consumeDash() && player.tryDash(this.inputSys.move)) {
        audio.dash();
        this.dropOnDash(player);
        this.wasDashReady = false;
      }
      if (!this.wasDashReady && player.dashReady) {
        this.wasDashReady = true;
        audio.dashReady();
      }
      player.update(dt, this.inputSys.move);
      player.safe = this.core.contains(player.x, player.y);
      this.updatePowers(dt);
      this.updateCollect(dt);
      this.updateDeposit(dt);
      this.updateRepair();
      this.updateEnemies(dt);
      this.hazards.update(dt);
      this.checkHazardDamage();
      if (this.hearts.update(dt, player)) this.onHeart();
    } else {
      player.update(dt, Phaser.Math.Vector2.ZERO);
      this.hazards.update(dt);
      if (this.stateName === 'dying') this.updateEnemies(dt, true);
    }

    this.recon.update();
    this.core.update(dt, this.core.contains(player.x, player.y) && player.carried.length > 0);
    if (this.stateName !== 'playing') this.collectibles.update(dt, NO_PLAYER, 0, [], 0, false);

    this.run.bestPercent = Math.max(this.run.bestPercent, this.recon.percent);
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.05;
      this.pushHud();
    }
  }

  get timeLeft() {
    return this.setup.time > 0 ? Math.max(0, this.setup.time - this.run.time) : null;
  }

  updateTimeLimit() {
    const left = this.timeLeft;
    const whole = Math.ceil(left);
    if (whole !== this.lastCountdown) {
      this.lastCountdown = whole;
      if (whole === 60) bus.emit(EV.TOAST, { title: '1 MINUTE LEFT', text: 'Restore the world before time runs out!', color: '#ffd34f' });
      if (whole <= 10 && whole > 0) audio.warning();
    }
    if (left <= 0) this.timeUp();
  }

  // Home power-ups (one at a time, inside the core zone)
  updatePowers(dt) {
    const res = this.powers.update(dt, this.player);
    if (!res) return;
    if (res === 'spawned') {
      audio.dashReady();
      if (!this.powerHintShown) {
        this.powerHintShown = true;
        bus.emit(EV.TOAST, { title: 'POWER-UP AT THE CORE', text: 'Grab it for a temporary power', color: '#ff5cf0' });
      }
      return;
    }
    const def = POWERS[res];
    const p = this.player;
    p.givePower(res);
    if (res === 'freeze') {
      for (const e of this.director.enemies) if (e.alive) e.stun(def.dur);
    }
    audio.unlockSkin();
    this.floatText(p.x, p.y - 30, def.label, def.css, 15);
    this.colorBurst(def.color, 26, p.x, p.y);
    this.shockwave(p.x, p.y, def.color, 2.5, 500);
    bus.emit(EV.TOAST, { title: def.label, text: def.sub, color: def.css });
  }

  // A dash shakes a few carried pixels loose behind the player.
  dropOnDash(p) {
    if (p.power === 'feather' || !p.carried.length) return;
    const list = p.carried.splice(Math.max(0, p.carried.length - DASH_DROP));
    list.forEach((c) => {
      const a = Math.atan2(-p.facing.y, -p.facing.x) + (Math.random() - 0.5) * 1.6;
      const r = 26 + Math.random() * 30;
      const x = Phaser.Math.Clamp(p.x + Math.cos(a) * r, 20, WORLD_W - 20);
      const y = Phaser.Math.Clamp(p.y + Math.sin(a) * r, 20, WORLD_H - 20);
      this.collectibles.spawn(x, y, c, p.x, p.y);
    });
  }

  // Enemies may not enter the home zone: push them back out to its edge.
  keepEnemiesOutOfHome() {
    const c = this.core;
    for (const e of this.director.enemies) {
      if (!e.alive) continue;
      const dx = e.x - c.x;
      const dy = e.y - c.y;
      const min = ZONE_RADIUS + e.radius + 2;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min) continue;
      const d = Math.sqrt(d2) || 1;
      const nx = dx / d;
      const ny = dy / d;
      // Just outside the edge: exactly on it, rounding can leave the enemy a
      // hair inside, and a reset every frame (which also zeroes its physics
      // speed) would pin it to the edge for good
      e.body.reset(c.x + nx * (min + 0.5), c.y + ny * (min + 0.5));
      const inward = e.vel.x * nx + e.vel.y * ny;
      if (inward < 0) {
        e.vel.x -= inward * nx;
        e.vel.y -= inward * ny;
      }
      e.body.setVelocity(e.vel.x, e.vel.y); // keep moving along / away from the edge
      e.deflect(nx, ny);
    }
  }

  updateCollect(dt) {
    const player = this.player;
    const res = this.collectibles.update(dt, player, this.recon.percent, this.director.dangers, this.inFlight);
    this.collectComboTimer -= dt;
    if (this.collectComboTimer <= 0) this.collectCombo = 0;
    for (const it of res.picked) {
      player.addPixel(it.color);
      this.run.collected++;
      addPixelsCollected(1);
      this.run.addScore(SCORE.collect);
      audio.collect(this.collectCombo++);
      this.collectComboTimer = 1.2;
    }
    if (res.picked.length && player.capacityLeft === 0) {
      this.floatText(player.x, player.y - 26, 'FULL! RETURN TO CORE', '#3ef6ff', 12);
    }
    if (res.full) audio.full();
    if (res.picked.length) this.checkAchievements();
  }

  updateDeposit(dt) {
    const player = this.player;
    const inside = this.core.contains(player.x, player.y);
    if (!inside || player.carried.length === 0) {
      if (this.depositBatch > 0) this.finishDeposit();
      return;
    }
    this.depositTimer -= dt;
    if (this.depositTimer > 0) return;
    this.depositTimer = 0.065;
    const idx = player.carried.length - 1;
    const color = player.carried.pop();
    const from = player.trailPosition(idx);
    this.flyPixel(from.x, from.y, color, this.depositBatch);
    this.depositBatch++;
  }

  flyPixel(x, y, color, order) {
    this.inFlight++;
    const img = this.flyPool.pop() || this.add.image(0, 0, 'px').setDepth(DEPTH.fx);
    img.setActive(true).setVisible(true).setPosition(x, y).setTint(color).setScale(0.8);
    const tx = this.core.x;
    const ty = this.core.y - 26;
    const midX = (x + tx) / 2 + (Math.random() - 0.5) * 80;
    const midY = Math.min(y, ty) - 60 - Math.random() * 40;
    const curve = new Phaser.Curves.QuadraticBezier(new Phaser.Math.Vector2(x, y), new Phaser.Math.Vector2(midX, midY), new Phaser.Math.Vector2(tx, ty));
    const p = { t: 0 };
    this.tweens.add({
      targets: p,
      t: 1,
      duration: 380,
      ease: 'Sine.easeIn',
      onUpdate: () => {
        const pt = curve.getPoint(p.t);
        img.setPosition(pt.x, pt.y).setScale(0.8 - p.t * 0.4);
      },
      onComplete: () => {
        img.setActive(false).setVisible(false);
        this.flyPool.push(img);
        this.inFlight--;
        this.onPixelDeposited(color, order);
      },
    });
  }

  onPixelDeposited(color, order) {
    if (this.stateName !== 'playing') return;
    this.run.deposited++;
    this.recon.restoreNext(this.recon.tilesPerPixel);
    this.run.addScore(SCORE.deposit);
    audio.deposit(order);
    this.core.pulse(color);
    this.core.setProgress(this.recon.percent, this.recon.level);
    audio.setProgress(this.recon.percent, this.recon.level);
    if (this.recon.percent >= 1 && this.stateName === 'playing') this.victory();
  }

  finishDeposit() {
    const n = this.depositBatch;
    this.depositBatch = 0;
    if (n <= 0) return;
    const mult = n >= 15 ? 2 : n >= 10 ? 1.5 : 1;
    const bonus = mult > 1 ? Math.round(n * SCORE.deposit * (mult - 1)) : 0;
    if (bonus) this.run.addScore(bonus);
    audio.depositDone(n);
    const label = mult > 1 ? `+${n} PIXELS  x${mult}` : `+${n} PIXELS`;
    this.floatText(this.core.x, this.core.y - 70, label, mult > 1 ? '#ffd34f' : '#9ffcff', mult > 1 ? 16 : 13);
    this.shockwave(this.core.x, this.core.y, 0x3ef6ff, 2 + n * 0.25, 600);
    if (n >= 10) this.shake(160, 0.004);
    this.checkAchievements();
  }

  updateRepair() {
    const n = this.recon.repairAround(this.player.x, this.player.y, 44);
    if (n > 0) {
      this.run.repaired += n;
      this.run.addScore(SCORE.repair * n);
      audio.repair();
      this.core.setProgress(this.recon.percent, this.recon.level);
      if (this.recon.percent >= 1 && this.stateName === 'playing') this.victory();
    }
  }

  enemyCtx() {
    if (!this._ctx) {
      this._ctx = {
        player: this.player,
        recon: this.recon,
        map: this.map,
        hazards: this.hazards,
        core: this.core,
        worldW: WORLD_W,
        worldH: WORLD_H,
        onCorrupt: (e, n) => this.onCorrupt(e, n),
        onBlink: (e, x0, y0, x1, y1) => {
          this.blinkFx.explode(10, x0, y0);
          this.blinkFx.explode(10, x1, y1);
        },
      };
    }
    this._ctx.difficulty = this.director.difficulty;
    this._ctx.enemies = this.director.enemies;
    return this._ctx;
  }

  updateEnemies(dt, passive = false) {
    const ctx = this.enemyCtx();
    if (!passive) this.director.updateDifficulty(this.recon.percent, this.run.time, this.recon.level);
    this.director.update(dt, passive ? 0 : this.recon.percent, this.player, ctx);
    this.keepEnemiesOutOfHome();
    if (passive) return;

    const p = this.player;
    for (const e of this.director.enemies) {
      if (!e.alive || e.spawnTime > 0) continue;
      const d = Phaser.Math.Distance.Between(p.x, p.y, e.x, e.y);
      if (d > e.damageRadius + PLAYER.radius - 2) continue;
      if (p.dashing && e.stunnable && !e.stunned) {
        e.stun(2.6);
        this.run.stuns++;
        this.run.addScore(SCORE.stun);
        audio.stun();
        this.shake(90, 0.004);
        this.floatText(e.x, e.y - 20, 'STUNNED!', '#fff27a', 12);
        if (e.kind === 'chaser' && e.stolen.length) {
          const list = e.dropStolen();
          list.forEach((c) => {
            const a = Math.random() * Math.PI * 2;
            const r = 30 + Math.random() * 40;
            const x = Phaser.Math.Clamp(e.x + Math.cos(a) * r, 20, WORLD_W - 20);
            const y = Phaser.Math.Clamp(e.y + Math.sin(a) * r, 20, WORLD_H - 20);
            this.collectibles.spawn(x, y, c, e.x, e.y);
          });
          this.floatText(e.x, e.y - 36, `${list.length} RECOVERED`, '#5dff7a', 12);
        }
      } else if (e.harmful && !p.invulnerable && !p.safe) {
        this.damagePlayer(e.x, e.y, e);
      }
    }
  }

  onHeart() {
    const p = this.player;
    p.lives = Math.min(PLAYER.lives, p.lives + 1);
    audio.unlockSkin();
    this.floatText(p.x, p.y - 28, '+1 LIFE', '#ff6b8a', 14);
    this.colorBurst(0xff3355, 24, p.x, p.y);
  }

  checkHazardDamage() {
    const p = this.player;
    if (p.invulnerable || p.safe) return;
    const h = this.hazards.list.find((z) => z.phase === 'active' && Phaser.Math.Distance.Between(p.x, p.y, z.x, z.y) < z.r - 6);
    if (h) this.damagePlayer(h.x, h.y, null);
  }

  damagePlayer(fromX, fromY, enemy) {
    const p = this.player;
    if (p.power === 'shield') {
      // The shield absorbs the hit completely
      p.power = null;
      p.powerT = 0;
      p.invuln = 1.2;
      audio.stun();
      this.shake(120, 0.006);
      this.shockwave(p.x, p.y, POWERS.shield.color, 2.2, 450);
      this.floatText(p.x, p.y - 30, 'BLOCKED!', POWERS.shield.css, 14);
      if (enemy && enemy.kind === 'chaser') {
        enemy.retreat = Math.max(enemy.retreat, 2);
        enemy.chaseTime = 0;
      }
      return;
    }
    p.hurt(fromX, fromY);
    this.run.hitsTaken++;
    audio.damage();
    this.shake(260, 0.012);
    this.cameras.main.flash(160, 255, 40, 80, true);
    bus.emit(EV.DAMAGE);
    // Every chaser backs off so the player gets a real chance to recover
    this.director.enemies.forEach((e) => {
      if (e.kind === 'chaser' && e.alive) {
        e.retreat = Math.max(e.retreat, 2.2);
        e.chaseTime = 0;
      }
    });
    if (enemy && enemy.kind === 'chaser' && p.carried.length) {
      const stolen = enemy.steal(p, 5);
      this.run.lost += stolen.length;
      audio.steal();
      this.floatText(p.x, p.y - 30, `-${stolen.length} STOLEN`, '#ff3355', 12);
    }
    if (p.lives <= 0) this.die();
  }

  onHazardErupt(h) {
    audio.hazard();
    const cam = this.cameras.main;
    if (cam.worldView.contains(h.x, h.y)) this.shake(180, 0.008);
    this.shockwave(h.x, h.y, COLORS.destroyer, h.r / 60, 400);
  }

  onCorrupt(e, n) {
    const cam = this.cameras.main;
    const visible = cam.worldView.contains(e.x, e.y);
    if (visible) {
      audio.corrupt();
      this.shake(80, 0.003);
      this.shockwave(e.x, e.y, COLORS.purple, 1.3, 400);
    }
    if (!this.hintCorruptShown) {
      this.hintCorruptShown = true;
      bus.emit(EV.TOAST, { title: 'WORLD CORRUPTED', text: 'Walk over purple tiles to repair them' });
    }
    this.core.setProgress(this.recon.percent, this.recon.level);
  }

  onEnemyWarn(kind) {
    audio.warning();
    if (!this.seenKinds.has(kind)) {
      this.seenKinds.add(kind);
      const info = ENEMY_INTRO[kind];
      bus.emit(EV.BANNER, { title: info.title, sub: info.sub, color: info.color, small: true });
    }
  }

  handleMilestone(level) {
    if (level >= 4) return; // the final restoration is handled by victory()
    const p = this.player;
    this.ambient.setLevel(level);
    this.core.setProgress(this.recon.percent, level);
    audio.milestone(level);
    audio.setProgress(this.recon.percent, level);
    this.run.addScore(SCORE.milestone);
    this.cameras.main.flash(400, 160, 255, 255, true);
    this.shake(300, 0.006);
    this.shockwave(this.core.x, this.core.y, 0xffffff, 14, 1400);
    this.shockwave(this.core.x, this.core.y, 0x3ef6ff, 10, 1100);
    this.fxBurst.explode(60, this.core.x, this.core.y - 26);
    const info = MILESTONE_TEXT[level];
    let sub = info.sub;
    if (p.lives < PLAYER.lives) {
      p.lives++;
      sub += ' · +1 LIFE';
    }
    bus.emit(EV.BANNER, { title: info.title, sub, color: '#3ef6ff' });
    this.checkAchievements();
  }

  checkAchievements() {
    const unlocked = checkUnlocks(this.run);
    unlocked.forEach((skin) => {
      audio.unlockSkin();
      bus.emit(EV.TOAST, { title: 'SKIN UNLOCKED', text: `${skin.name}: pick it in the Skins menu`, color: '#' + skin.color.toString(16).padStart(6, '0') });
    });
  }

  // ------------------------------------------------------------- end states

  timeUp() {
    this.stateName = 'dying';
    this.player.frozen = true;
    audio.gameOver();
    audio.setDucked(true);
    this.cameras.main.flash(500, 255, 211, 79, true);
    this.hazards.clear();
    Platform.gameplayStop();
    bus.emit(EV.BANNER, { title: 'TIME UP', sub: `${Math.floor(this.recon.percent * 100)}% of the world restored`, color: '#ffd34f' });
    this.time.delayedCall(2200, () => {
      const records = recordRun(this.run, true);
      const unlocked = checkUnlocks(this.run);
      bus.emit(EV.GAME_OVER, this.run.summary({ records, unlocked, reason: 'time' }));
    });
  }

  die() {
    this.stateName = 'dying';
    const p = this.player;
    p.alive = false;
    p.carried.length = 0;
    p.view.setVisible(false);
    p.glow.setVisible(false);
    p.shadow.setVisible(false);
    this.colorBurst(this.skin.color, 70, p.x, p.y);
    audio.shatter();
    audio.gameOver();
    audio.setDucked(true);
    this.shake(500, 0.02);
    this.cameras.main.zoomTo(this.cameras.main.zoom * 1.25, 1200, 'Cubic.easeOut');
    Platform.gameplayStop();
    this.time.delayedCall(1500, () => {
      const records = recordRun(this.run, true);
      const unlocked = checkUnlocks(this.run);
      bus.emit(EV.GAME_OVER, this.run.summary({ records, unlocked }));
    });
  }

  victory() {
    this.stateName = 'victory';
    this.run.won = true;
    this.run.bestPercent = 1;
    this.run.addScore(SCORE.victory + this.player.lives * SCORE.lifeBonus + Math.max(0, 900 - this.run.time) * 10);
    const p = this.player;
    p.frozen = true;
    p.invuln = 0;
    while (p.carried.length) {
      const i = p.carried.length - 1;
      const from = p.trailPosition(i);
      this.flyPixel(from.x, from.y, p.carried.pop(), i);
    }
    Platform.gameplayStop();
    Platform.happytime();

    this.recon.flush();
    this.hazards.clear();
    this.director.purifyAll(this.fxBurst);
    this.collectibles.items.forEach((it, i) => {
      this.time.delayedCall(i * 15, () => {
        this.collectibles.burst.setParticleTint(it.color);
        this.collectibles.burst.explode(6, it.sprite.x, it.sprite.y);
      });
    });
    this.time.delayedCall(10, () => this.collectibles.clear());

    // Final restoration animation
    audio.milestone(4);
    audio.setMode('victory');
    audio.setProgress(1, 4);
    this.ambient.setLevel(4);
    this.core.setProgress(1, 4);
    const cam = this.cameras.main;
    cam.stopFollow();
    cam.removeBounds();
    cam.flash(900, 255, 255, 255, true);
    this.shake(600, 0.01);
    const fit = Math.min(this.scale.width / (WORLD_W + 120), this.scale.height / (WORLD_H + 120));
    cam.pan(CENTER_X, CENTER_Y, 2200, 'Cubic.easeInOut');
    cam.zoomTo(Math.max(0.2, fit), 2600, 'Cubic.easeInOut');

    // World lights up from dim to full brightness
    const glowUp = { v: 0.45 };
    this.recon.rt.setTint(0x777777);
    this.tweens.add({
      targets: glowUp,
      v: 1,
      duration: 2600,
      ease: 'Sine.easeInOut',
      onUpdate: () => {
        const c = Math.round(glowUp.v * 255);
        this.recon.rt.setTint(Phaser.Display.Color.GetColor(c, c, c));
      },
    });
    for (let i = 0; i < 5; i++) {
      this.time.delayedCall(i * 380, () => {
        this.shockwave(CENTER_X, CENTER_Y, PIXEL_COLORS[i % PIXEL_COLORS.length], 30, 2200);
        this.fxBurst.explode(50, CENTER_X, CENTER_Y - 26);
      });
    }
    this.time.delayedCall(400, () => audio.victory());
    this.time.addEvent({
      delay: 260,
      repeat: 30,
      callback: () => {
        const pt = this.ambient.randomWorldPoint();
        this.ambient.firework(pt.x, pt.y);
        audio.firework();
      },
    });
    bus.emit(EV.BANNER, { title: 'WORLD RESTORED', sub: 'The last pixel brought everything back', color: '#ffd34f', long: true });

    this.time.delayedCall(6200, () => {
      const records = recordRun(this.run, true);
      const unlocked = checkUnlocks(this.run);
      bus.emit(EV.VICTORY, this.run.summary({ records, unlocked, lives: this.player.lives }));
    });
  }

  // ----------------------------------------------------------------- HUD data

  pushHud(force = false) {
    const p = this.player;
    const cam = this.cameras.main;
    const view = cam.worldView;
    // Arrow toward the core when it is off-screen and the player carries pixels
    let homeAngle = null;
    if (p.carried.length > 0 && !view.contains(this.core.x, this.core.y)) {
      homeAngle = Math.atan2(this.core.y - p.y, this.core.x - p.x);
    }
    const hud = {
      score: this.run.score,
      lives: p.lives,
      maxLives: PLAYER.lives,
      carried: p.carried.length,
      capacity: PLAYER.capacity,
      colors: p.carried,
      percent: this.recon.percent,
      time: this.run.time,
      timeLeft: this.timeLeft,
      dash: p.dashCharge,
      power: p.power && p.alive ? { label: POWERS[p.power].label, css: POWERS[p.power].css, frac: p.powerT / POWERS[p.power].dur } : null,
      safe: p.safe && p.alive,
      homeAngle,
      corrupted: this.recon.corrupted.size,
      milestones: MILESTONES,
      force,
    };
    bus.emit(EV.HUD, hud);
  }

  // Data for the minimap (read by the DOM UI)
  minimapData() {
    return {
      player: this.player,
      enemies: this.director.enemies,
      pixels: this.collectibles.items,
      hazards: this.hazards.list,
      heart: this.hearts.position,
      powers: this.powers.current ? [{ x: this.powers.current.x, y: this.powers.current.y, css: POWERS[this.powers.current.type].css }] : [],
      view: this.cameras.main.worldView,
    };
  }

  setSkin(skin) {
    this.skin = skin;
    this.player.setSkin(skin);
  }
}
