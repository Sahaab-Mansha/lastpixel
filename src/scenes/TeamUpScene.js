// Team Up (online co-op) client scene.
// The server is authoritative. This scene predicts the local player with the
// shared movement code (reconciling on every snapshot), interpolates remote
// players and enemies ~100 ms in the past, and turns server events into effects.

import Phaser from 'phaser';
import { WORLD_W, WORLD_H, TILE, DEPTH, PIXEL_COLORS, PLAYER, COLORS, ZONE_RADIUS, POWERS, POWER_BY_CODE } from '../config.js';
import { PowerOrbViews } from '../systems/HomePowers.js';
import { bus, EV } from '../core/Events.js';
import { audio } from '../core/Audio.js';
import { store } from '../core/Storage.js';
import { Platform } from '../core/Platform.js';
import { WorldMap } from '../world/WorldMap.js';
import { Decorations } from '../world/Decorations.js';
import { Reconstruction } from '../world/Reconstruction.js';
import { Ambient } from '../world/Ambient.js';
import { CoreZone } from '../world/CoreZone.js';
import { Hazards } from '../systems/Hazards.js';
import { InputSystem } from '../systems/Input.js';
import { NetAvatar } from '../entities/NetAvatar.js';
import { NetEnemyView } from '../entities/NetEnemyView.js';
import { DT, PLAYER_HP, TEAMUP_STATIONS, newPlayerState, stepPlayer } from '../net/sim/shared.js';
import { fitZoom, TEXT_RES } from './camera.js';

const INTERP_DELAY = 0.1; // seconds behind the newest snapshot
const HAZARD_PHASE = ['warn', 'active', 'fade'];
const css = (c) => '#' + c.toString(16).padStart(6, '0');

export class TeamUpScene extends Phaser.Scene {
  constructor(key = 'TeamUp') {
    super(key);
  }

  init(data) {
    this.net = data.net;
    this.startMsg = data.start;
  }

  create() {
    const start = this.startMsg;
    this.myId = this.net.id;
    this.matchTime = start.matchTime;
    this.ended = false;

    this.stationTiles = start.stations || TEAMUP_STATIONS;
    this.map = new WorldMap(start.seed, this.stationTiles);
    this.decorations = new Decorations(this, this.map);
    this.recon = new Reconstruction(this, this.map, this.decorations);
    const plaza = this.map.terrain.filter((t) => t === 'plaza').length;
    this.recon.restoreNext(plaza, false);
    this.stations = this.stationTiles.map((s) => new CoreZone(this, s.tx * TILE, s.ty * TILE));
    this.ambient = new Ambient(this, this.map, this.recon);
    this.hazards = new Hazards(this, () => {});
    this.powerViews = new PowerOrbViews(this);
    this.powerHintShown = false;
    this.warnGfx = this.add.graphics().setDepth(DEPTH.hazard + 1);
    this.warnings = [];

    this.avatars = new Map();
    start.players.forEach((p) => this.avatars.set(p.id, new NetAvatar(this, p, p.id === this.myId, this.avatarOpts())));
    this.me = this.avatars.get(this.myId);

    // Local prediction state
    const home = this.homeStations()[0] || this.stations[0];
    this.pred = newPlayerState(home.x, home.y + 50);
    this.pending = [];
    this.seq = 0;
    this.acc = 0;
    this.offset = { x: 0, y: 0 };
    this.hasSnap = false;

    // Pixels and enemies (pooled views)
    this.pixels = new Map();
    this.pixelPool = [];
    this.enemyViews = new Map();
    this.enemyPool = [];
    this.flyPool = [];

    // Interpolation buffer
    this.snaps = [];
    this.renderTime = 0;
    this.latest = null;

    this.burst = this.add
      .particles(0, 0, 'dot', {
        lifespan: 450,
        speed: { min: 50, max: 180 },
        scale: { start: 1, end: 0 },
        alpha: { start: 1, end: 0 },
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH.fx);
    this.bigBurst = this.add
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

    const touch = this.registry.get('touch');
    this.inputSys = new InputSystem(this, touch);

    const cam = this.cameras.main;
    cam.setBounds(-200, -200, WORLD_W + 400, WORLD_H + 400);
    cam.setBackgroundColor('#080a12');
    cam.setRoundPixels(true);
    cam.centerOn(this.pred.x, this.pred.y);
    this.applyZoom();
    this.scale.on('resize', this.applyZoom, this);

    this.onSnap = (s) => this.handleSnapshot(s);
    this.onEnd = (m) => this.handleEnd(m);
    this.net.on('s', this.onSnap);
    this.net.on('end', this.onEnd);
    this.events.once('shutdown', () => this.cleanup());

    audio.setMode('game');
    audio.setProgress(this.recon.percent, 0);
    Platform.gameplayStart();
    this.introBanner();
  }

  introBanner() {
    bus.emit(EV.BANNER, { title: 'TEAM UP', sub: 'Restore the world together · revive fallen teammates', color: '#3ef6ff', small: true });
  }

  // Stations this player can deposit at (the home arrow points to the nearest)
  homeStations() {
    return this.stations || [];
  }

  // Trail layout for player avatars (Rival uses a longer snake tail)
  avatarOpts() {
    return {};
  }

  get capacity() {
    return PLAYER.capacity;
  }

  get maxLives() {
    return PLAYER_HP;
  }

  // Weight the local prediction uses for load slowdown
  loadFor(st) {
    return st.colors.length;
  }

  // Extra per-snapshot state for subclasses (called after tiles are applied)
  applyExtra() {}

  // Extra HUD fields for subclasses
  hudExtra() {
    return {};
  }

  applyZoom() {
    if (this.ended) return;
    this.cameras.main.setZoom(fitZoom(this.scale.width, this.scale.height));
  }

  cleanup() {
    this.net.off('s', this.onSnap);
    this.net.off('end', this.onEnd);
    this.scale.off('resize', this.applyZoom, this);
    this.inputSys.destroy();
    Platform.gameplayStop();
  }

  shake(d, i) {
    if (store.settings.shake) this.cameras.main.shake(d, i);
  }

  floatText(x, y, text, color = '#ffffff', size = 13) {
    const t = this.add
      .text(x, y, text, { fontFamily: '"Courier New", monospace', fontStyle: 'bold', fontSize: `${size}px`, color, stroke: '#05060c', strokeThickness: 4 })
      .setOrigin(0.5)
      .setResolution(TEXT_RES)
      .setDepth(DEPTH.overlay);
    this.tweens.add({ targets: t, y: y - 36, alpha: { from: 1, to: 0 }, duration: 900, onComplete: () => t.destroy() });
  }

  shockwave(x, y, color, scale, duration = 700) {
    const r = this.add.image(x, y, 'ring').setTint(color).setBlendMode('ADD').setDepth(DEPTH.fx).setScale(0.1);
    this.tweens.add({ targets: r, scale, alpha: { from: 0.9, to: 0 }, duration, onComplete: () => r.destroy() });
  }

  inView(x, y) {
    return this.cameras.main.worldView.contains(x, y);
  }

  // ------------------------------------------------------------ snapshots

  handleSnapshot(s) {
    // Unpack players
    const players = new Map();
    for (const a of s.p) {
      players.set(a[0], {
        x: a[1], y: a[2], vx: a[3], vy: a[4], fx: a[5], fy: a[6],
        dashT: a[7] / 1000, dashCd: a[8] / 1000, knockT: a[9] / 1000, invuln: a[10] / 1000,
        hp: a[11], down: a[12] === 1, colors: a[13] ? [...a[13]].map(Number) : [], revive: a[14], ack: a[15],
        power: a[16] || 0, powerT: (a[17] || 0) / 1000, prism: a[18] || 0,
      });
    }
    const enemies = new Map();
    for (const e of s.e) enemies.set(e[0], { kind: e[1], x: e[2], y: e[3], vx: e[4], flags: e[5], extra: e[6], max: e[7] });
    this.snaps.push({ time: s.tm, players, enemies });
    if (this.snaps.length > 30) this.snaps.shift();
    if (!this.hasSnap) {
      this.renderTime = s.tm - INTERP_DELAY;
      this.hasSnap = true;
    }
    this.latest = { ...s, players, enemies };

    // Tiles, pixels, hazards
    if (s.ta.length) this.recon.applyRestored(s.ta);
    if (s.tc.length) this.recon.applyCorrupted(s.tc);
    this.applyExtra(s, players);
    for (const [id, x, y, c] of s.pa) this.addPixel(id, x, y, c);
    this.hazardList = s.h.map((h) => ({ x: h[1], y: h[2], r: h[3], phase: HAZARD_PHASE[h[4]], t: h[5], dur: h[6] }));
    for (const ev of s.ev) this.handleEvent(ev, players);
    for (const id of s.pr) this.removePixel(id);
    this.powerViews.sync((s.pu || []).map(([id, x, y, code]) => ({ id, x, y, type: POWER_BY_CODE[code] })));

    // Players that left
    for (const [id, av] of this.avatars) {
      if (!players.has(id)) {
        av.destroy();
        this.avatars.delete(id);
      }
    }
    for (const [id, st] of players) this.avatars.get(id)?.setState(st);

    // Reconcile the local prediction with the authoritative state
    const mine = players.get(this.myId);
    if (mine) {
      const before = { x: this.pred.x, y: this.pred.y };
      Object.assign(this.pred, {
        x: mine.x, y: mine.y, vx: mine.vx, vy: mine.vy, fx: mine.fx, fy: mine.fy,
        dashT: mine.dashT, dashCd: mine.dashCd, knockT: mine.knockT, invuln: mine.invuln,
        carried: this.loadFor(mine), down: mine.down, power: mine.power, powerT: mine.powerT,
      });
      this.pending = this.pending.filter((p) => p.seq > mine.ack);
      for (const inp of this.pending) stepPlayer(this.pred, inp, DT, this.map);
      // Hide small corrections by easing the visual offset to zero
      this.offset.x += before.x - this.pred.x;
      this.offset.y += before.y - this.pred.y;
      if (Math.hypot(this.offset.x, this.offset.y) > 120) this.offset.x = this.offset.y = 0;
    }
  }

  handleEvent(ev, players) {
    const [type, a, b, c, d, e] = ev;
    const av = this.avatars.get(a);
    const mine = a === this.myId;
    switch (type) {
      case 'pick': {
        const px = this.pixels.get(b);
        if (px) {
          this.burst.setParticleTint(PIXEL_COLORS[px.c]);
          this.burst.explode(8, px.sprite.x, px.sprite.y);
        }
        if (mine) audio.collect(this.pickCombo = (this.pickCombo || 0) + 1);
        break;
      }
      case 'dep': {
        const st = this.stations[b];
        if (!av || !st) break;
        const from = av.trailPos(Math.max(0, av.colors.length - 1));
        this.flyPixel(from.x, from.y, st, PIXEL_COLORS[c]);
        if (mine) audio.deposit(this.depCount = (this.depCount || 0) + 1);
        break;
      }
      case 'power': {
        // a = player, b = power code, c = orb id
        const type = POWER_BY_CODE[b];
        const def = POWERS[type];
        this.powerViews.remove(c, true);
        if (!def || !av) break;
        if (this.inView(av.x, av.y)) {
          this.floatText(av.x, av.y - 34, mine ? def.label : `${av.name}: ${def.label}`, def.css, mine ? 15 : 12);
          this.shockwave(av.x, av.y, def.color, 2.5, 500);
        }
        if (mine) {
          audio.unlockSkin();
          bus.emit(EV.TOAST, { title: def.label, text: def.sub, color: def.css });
        }
        break;
      }
      case 'pspawn':
        audio.dashReady();
        if (!this.powerHintShown) {
          this.powerHintShown = true;
          bus.emit(EV.TOAST, { title: 'POWER-UP AT A STATION', text: 'Grab it before it fades. Check the minimap', color: '#ff5cf0' });
        }
        break;
      case 'shield':
        if (av && this.inView(av.x, av.y)) {
          this.shockwave(av.x, av.y, POWERS.shield.color, 2.2, 450);
          this.floatText(av.x, av.y - 30, 'BLOCKED!', POWERS.shield.css, 14);
        }
        if (mine) {
          audio.stun();
          this.shake(120, 0.006);
        }
        break;
      case 'hit':
        if (mine) {
          audio.damage();
          this.shake(260, 0.012);
          this.cameras.main.flash(160, 255, 40, 80, true);
          bus.emit(EV.DAMAGE);
        } else if (av && this.inView(av.x, av.y)) this.shockwave(av.x, av.y, 0xff3355, 1, 300);
        break;
      case 'steal':
        if (av) this.floatText(av.x, av.y - 30, `-${b} STOLEN`, '#ff3355', 12);
        if (mine) audio.steal();
        break;
      case 'down':
        if (av) {
          this.burst.setParticleTint(av.color);
          this.burst.explode(40, av.x, av.y);
        }
        audio.shatter();
        if (mine) bus.emit(EV.BANNER, { title: 'YOU ARE DOWN', sub: 'A teammate can revive you by standing next to you', color: '#ff3355', small: true });
        else if (av) bus.emit(EV.TOAST, { title: `${av.name} IS DOWN`, text: 'Stand next to them to revive!', color: css(av.color) });
        break;
      case 'revive': {
        if (av) {
          this.bigBurst.explode(30, av.x, av.y);
          this.shockwave(av.x, av.y, av.color, 2, 500);
        }
        audio.unlockSkin();
        const by = this.avatars.get(b);
        if (av) bus.emit(EV.TOAST, { title: `${av.id === this.myId ? 'YOU ARE' : av.name} REVIVED`, text: by ? (by.id === this.myId ? 'Nice save!' : `Thanks, ${by.name}!`) : 'Back in action', color: '#5dff7a' });
        break;
      }
      case 'stun': {
        const en = this.enemyViews.get(a);
        if (en) {
          this.floatText(en.view.x, en.view.y - 20, 'STUNNED!', '#fff27a', 12);
          if (b === this.myId) audio.stun();
        }
        break;
      }
      case 'blink': {
        this.burst.setParticleTint(COLORS.purple);
        this.burst.explode(10, b, c);
        this.burst.explode(10, d, e);
        break;
      }
      case 'corrupt': {
        const en = this.enemyViews.get(a);
        if (en && this.inView(en.view.x, en.view.y)) {
          audio.corrupt();
          this.shockwave(en.view.x, en.view.y, COLORS.purple, 1.3, 400);
        }
        break;
      }
      case 'warn':
        audio.warning();
        this.warnings.push({ kind: a, x: b, y: c, t: a === 2 ? 2.5 : 1.4, total: a === 2 ? 2.5 : 1.4 });
        break;
      case 'erupt':
        audio.hazard();
        break;
      case 'milestone':
        this.ambient.setLevel(a);
        audio.milestone(a);
        audio.setProgress(this.recon.percent, a);
        this.cameras.main.flash(400, 160, 255, 255, true);
        this.stations.forEach((s) => this.shockwave(s.x, s.y, 0xffffff, 10, 1200));
        bus.emit(EV.BANNER, { title: `${a * 25}% RESTORED`, sub: a === 3 ? 'Everyone healed · the Null King stirs...' : 'Everyone healed by one', color: '#3ef6ff' });
        break;
      case 'boss':
        audio.milestone(4);
        this.shake(600, 0.012);
        bus.emit(EV.BANNER, { title: 'NULL KING', sub: 'When it slams, it is exposed: DASH into it!', color: '#ff2a6d' });
        break;
      case 'charge':
        audio.warning();
        break;
      case 'slam': {
        const en = this.enemyViews.get(a);
        this.shake(400, 0.014);
        audio.hazard();
        if (en) this.shockwave(en.view.x, en.view.y, COLORS.destroyer, 4, 500);
        break;
      }
      case 'bosshit': {
        const en = [...this.enemyViews.values()].find((v) => v.kind === 2);
        audio.stun();
        this.shake(200, 0.01);
        if (en) {
          this.bigBurst.explode(25, en.view.x, en.view.y);
          this.floatText(en.view.x, en.view.y - 50, b > 0 ? `HIT! ${b} LEFT` : 'DEFEATED!', '#ffe14f', 16);
        }
        break;
      }
      case 'left': {
        const gone = this.avatars.get(a);
        if (gone) bus.emit(EV.TOAST, { title: `${gone.name} LEFT`, text: 'Disconnected from the match', color: '#8a93b8' });
        break;
      }
      default:
        break;
    }
  }

  handleEnd(msg) {
    if (this.ended) return;
    this.ended = true;
    const sum = msg.summary;
    Platform.gameplayStop();
    if (sum.won) {
      Platform.happytime();
      audio.victory();
      audio.setMode('victory');
      this.ambient.setLevel(4);
      // Restore everything that is left for the finale
      const rest = [];
      for (let i = 0; i < this.map.count; i++) if (this.recon.state[i] !== 1) rest.push(i);
      this.recon.applyRestored(rest);
      this.enemyViews.forEach((v) => {
        this.bigBurst.explode(30, v.view.x, v.view.y);
        v.hide();
      });
      const cam = this.cameras.main;
      cam.removeBounds();
      cam.flash(900, 255, 255, 255, true);
      const fit = Math.min(this.scale.width / (WORLD_W + 120), this.scale.height / (WORLD_H + 120));
      cam.pan(WORLD_W / 2, WORLD_H / 2, 2200, 'Cubic.easeInOut');
      cam.zoomTo(Math.max(0.2, fit), 2600, 'Cubic.easeInOut');
      this.time.addEvent({
        delay: 260,
        repeat: 24,
        callback: () => {
          const pt = this.ambient.randomWorldPoint();
          this.ambient.firework(pt.x, pt.y);
          audio.firework();
        },
      });
      bus.emit(EV.BANNER, sum.reason === 'boss'
        ? { title: 'BOSS DEFEATED', sub: 'The Null King fell · the world lives again', color: '#ffd34f', long: true }
        : { title: 'WORLD RESTORED', sub: 'Together, the last pixels brought it back', color: '#ffd34f', long: true });
    } else {
      audio.gameOver();
      audio.setDucked(true);
      bus.emit(EV.BANNER, { title: sum.reason === 'time' ? 'TIME UP' : 'TEAM DOWN', sub: `${Math.floor(sum.percent * 100)}% of the world restored`, color: '#ff3355' });
    }
    this.time.delayedCall(sum.won ? 5500 : 2200, () => bus.emit('teamup-end', sum));
  }

  // --------------------------------------------------------------- pixels

  addPixel(id, x, y, c) {
    if (this.pixels.has(id)) return;
    const it = this.pixelPool.pop() || {
      sprite: this.add.image(0, 0, 'px').setDepth(DEPTH.collectible),
      glow: this.add.image(0, 0, 'glow').setBlendMode('ADD').setScale(0.7).setDepth(DEPTH.collectible - 0.5),
    };
    it.x = x;
    it.y = y;
    it.c = c;
    it.phase = Math.random() * 6;
    it.sprite.setVisible(true).setTint(PIXEL_COLORS[c]).setPosition(x, y).setScale(0);
    it.glow.setVisible(true).setTint(PIXEL_COLORS[c]).setPosition(x, y);
    this.tweens.add({ targets: it.sprite, scale: 1, duration: 300, ease: 'Back.easeOut' });
    this.pixels.set(id, it);
  }

  removePixel(id) {
    const it = this.pixels.get(id);
    if (!it) return;
    this.pixels.delete(id);
    this.tweens.killTweensOf(it.sprite);
    it.sprite.setVisible(false);
    it.glow.setVisible(false);
    this.pixelPool.push(it);
  }

  flyPixel(x, y, station, color) {
    const img = this.flyPool.pop() || this.add.image(0, 0, 'px').setDepth(DEPTH.fx);
    img.setVisible(true).setPosition(x, y).setTint(color).setScale(0.8);
    const tx = station.x;
    const ty = station.y - 26;
    const curve = new Phaser.Curves.QuadraticBezier(
      new Phaser.Math.Vector2(x, y),
      new Phaser.Math.Vector2((x + tx) / 2 + (Math.random() - 0.5) * 80, Math.min(y, ty) - 70),
      new Phaser.Math.Vector2(tx, ty)
    );
    const p = { t: 0 };
    this.tweens.add({
      targets: p,
      t: 1,
      duration: 380,
      ease: 'Sine.easeIn',
      onUpdate: () => {
        const pt = curve.getPoint(p.t);
        img.setPosition(pt.x, pt.y);
      },
      onComplete: () => {
        img.setVisible(false);
        this.flyPool.push(img);
        station.pulse?.(color);
      },
    });
  }

  // ---------------------------------------------------------------- update

  sampleAt(time) {
    const s = this.snaps;
    if (!s.length) return null;
    let i = s.length - 1;
    while (i > 0 && s[i - 1].time > time) i--;
    const b = s[i];
    const a = s[i - 1] || b;
    const span = b.time - a.time;
    const k = span > 0 ? Phaser.Math.Clamp((time - a.time) / span, 0, 1) : 1;
    return { a, b, k };
  }

  update(time, delta) {
    const dt = Math.min(delta / 1000, 0.1);
    if (!this.hasSnap) return;

    // Fixed-rate local input + prediction
    if (!this.ended) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= DT && steps < 4) {
        this.acc -= DT;
        steps++;
        this.inputSys.update(this.pred);
        const dash = this.inputSys.consumeDash();
        const inp = {
          seq: ++this.seq,
          mx: Math.round(this.inputSys.move.x * 100) / 100,
          my: Math.round(this.inputSys.move.y * 100) / 100,
          dash,
        };
        if (stepPlayer(this.pred, inp, DT, this.map)) audio.dash();
        this.pending.push(inp);
        if (this.pending.length > 90) this.pending.shift();
        this.net.send({ t: 'i', ...inp });
      }
    }

    // Interpolation clock: follow the newest snapshot with a fixed delay
    this.renderTime += dt;
    const newest = this.snaps[this.snaps.length - 1].time;
    const target = newest - INTERP_DELAY;
    if (Math.abs(this.renderTime - target) > 0.25) this.renderTime = target;
    else this.renderTime += (target - this.renderTime) * 0.05;
    const smp = this.sampleAt(this.renderTime);

    // Players
    this.offset.x *= Math.pow(0.001, dt);
    this.offset.y *= Math.pow(0.001, dt);
    for (const [id, av] of this.avatars) {
      if (id === this.myId) {
        av.place(this.pred.x + this.offset.x, this.pred.y + this.offset.y, this.pred.vx, this.pred.fx);
        av.dashing = this.pred.dashT > 0;
      } else if (smp) {
        const pa = smp.a.players.get(id);
        const pb = smp.b.players.get(id);
        if (pb) {
          const from = pa || pb;
          av.place(Phaser.Math.Linear(from.x, pb.x, smp.k), Phaser.Math.Linear(from.y, pb.y, smp.k), pb.vx, pb.fx);
        }
      }
      av.update(dt);
    }

    // Enemies
    const seen = new Set();
    if (smp) {
      for (const [id, eb] of smp.b.enemies) {
        seen.add(id);
        let v = this.enemyViews.get(id);
        if (!v) {
          v = (this.enemyPool.pop() || new NetEnemyView(this)).reset(eb.kind);
          this.enemyViews.set(id, v);
        }
        const ea = smp.a.enemies.get(id) || eb;
        v.update(dt, Phaser.Math.Linear(ea.x, eb.x, smp.k), Phaser.Math.Linear(ea.y, eb.y, smp.k), eb.vx, eb.flags, eb.extra);
      }
    }
    for (const [id, v] of this.enemyViews) {
      if (!seen.has(id) && !this.ended) {
        v.hide();
        this.enemyViews.delete(id);
        this.enemyPool.push(v);
      }
    }

    // Pixels bob
    const t = time / 1000;
    for (const it of this.pixels.values()) {
      if (this.tweens.isTweening(it.sprite)) continue;
      it.sprite.setPosition(it.x, it.y + Math.sin(t * 3 + it.phase) * 2.5);
      it.glow.setPosition(it.x, it.y).setAlpha(0.45 + Math.sin(t * 4 + it.phase) * 0.15);
    }

    this.hazards.render(this.hazardList || [], dt);
    this.powerViews.update(dt);
    this.drawWarnings(dt);
    this.recon.update();
    const pct = this.recon.percent;
    const meCarry = this.me ? this.me.colors.length : 0;
    this.stations.forEach((s) => {
      s.setProgress(pct, this.recon.level);
      s.update(dt, meCarry > 0 && Math.hypot(this.pred.x - s.x, this.pred.y - s.y) < ZONE_RADIUS);
    });

    // Camera follows the predicted local player
    if (!this.ended && this.me) {
      const cam = this.cameras.main;
      const tx = this.me.x - cam.width / 2;
      const ty = this.me.y - cam.height / 2;
      cam.scrollX += (tx - cam.scrollX) * Math.min(1, dt * 7);
      cam.scrollY += (ty - cam.scrollY) * Math.min(1, dt * 7);
    }

    this.hudTimer = (this.hudTimer || 0) - dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.05;
      this.pushHud();
    }
  }

  drawWarnings(dt) {
    const g = this.warnGfx;
    g.clear();
    for (let i = this.warnings.length - 1; i >= 0; i--) {
      const w = this.warnings[i];
      w.t -= dt;
      if (w.t <= 0) {
        this.warnings.splice(i, 1);
        continue;
      }
      const k = 1 - w.t / w.total;
      const col = [0xff3355, 0xb04bff, 0xff2a6d][w.kind];
      const big = w.kind === 2 ? 2.2 : 1;
      g.lineStyle(2, col, Math.floor(w.t * 10) % 2 ? 0.9 : 0.3);
      g.strokeCircle(w.x, w.y, (40 - k * 26) * big);
      g.fillStyle(col, 0.3 * k);
      g.fillCircle(w.x, w.y, 14 * big);
    }
  }

  pushHud() {
    const s = this.latest;
    if (!s || !this.me) return;
    const view = this.cameras.main.worldView;
    let homeAngle = null;
    if (this.loadFor(this.me) > 0) {
      let best = null;
      let bd = Infinity;
      for (const st of this.homeStations()) {
        const d = Math.hypot(st.x - this.me.x, st.y - this.me.y);
        if (d < bd) {
          bd = d;
          best = st;
        }
      }
      if (best && !view.contains(best.x, best.y)) homeAngle = Math.atan2(best.y - this.me.y, best.x - this.me.x);
    }
    const boss = [...s.enemies.values()].find((e) => e.kind === 2);
    bus.emit(EV.HUD, {
      score: s.sc,
      lives: this.me.down ? 0 : this.me.hp,
      maxLives: this.maxLives,
      carried: this.me.colors.length,
      capacity: this.capacity,
      colors: this.me.colors.map((c) => PIXEL_COLORS[c]),
      percent: this.recon.percent,
      time: s.tm,
      timeLeft: this.matchTime > 0 ? Math.max(0, this.matchTime - s.tm) : null,
      power: this.me.power && !this.me.down ? { label: POWERS[this.me.power].label, css: POWERS[this.me.power].css, frac: Math.max(0, this.me.powerT) / POWERS[this.me.power].dur } : null,
      safe: !this.me.down && this.stations.some((st) => Math.hypot(st.x - this.pred.x, st.y - this.pred.y) < ZONE_RADIUS),
      dash: 1 - Math.max(0, this.pred.dashCd) / PLAYER.dashCooldown,
      homeAngle,
      corrupted: this.recon.corrupted.size,
      team: [...this.avatars.values()].map((a) => ({ id: a.id, name: a.name, slot: a.slot, hp: a.hp, down: a.down, me: a.id === this.myId })),
      boss: boss ? { hp: boss.extra, max: boss.max } : null,
      ...this.hudExtra(s),
    });
  }

  minimapData() {
    return {
      player: this.me ? { x: this.me.x, y: this.me.y, alive: true } : { x: 0, y: 0, alive: false },
      teammates: [...this.avatars.values()].filter((a) => a !== this.me).map((a) => ({ x: a.x, y: a.y, color: css(a.color), down: a.down })),
      enemies: this.latest ? [...this.latest.enemies.values()].map((e) => ({ x: e.x, y: e.y, alive: true, kind: ['chaser', 'glitch', 'destroyer'][e.kind] })) : [],
      pixels: [...this.pixels.values()],
      hazards: this.hazardList || [],
      stations: this.stations.map((s) => ({ x: s.x, y: s.y })),
      powers: [...this.powerViews.orbs.values()].map((o) => ({ x: o.x, y: o.y, css: POWERS[o.type].css })),
      view: this.cameras.main.worldView,
    };
  }
}

