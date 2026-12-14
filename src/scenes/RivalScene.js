// Rival (online competitive territory) client scene.
// Everything networked (prediction, interpolation, pixels, enemies, power-ups)
// comes from TeamUpScene; this adds tile ownership (a colour overlay on the
// restored world), per-player cores, the Prism, the scoreboard and the
// rival-specific events and ending.

import Phaser from 'phaser';
import { WORLD_W, WORLD_H, TILE, MAP_W, MAP_H, DEPTH, ZONE_RADIUS, TERRAIN_CSS, PIXEL_COLORS } from '../config.js';
import { bus, EV } from '../core/Events.js';
import { audio } from '../core/Audio.js';
import { Platform } from '../core/Platform.js';
import { TeamUpScene } from './TeamUpScene.js';
import { TEAM_COLORS, RIVAL, rivalLoad } from '../net/sim/shared.js';

const css = (c) => '#' + c.toString(16).padStart(6, '0');

// Mix a team colour into a terrain colour for the minimap
function mixCss(a, b, k) {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (v, s) => (v >> s) & 255;
  const m = (s) => Math.round(ch(pa, s) * (1 - k) + ch(pb, s) * k);
  return `rgb(${m(16)},${m(8)},${m(0)})`;
}

export class RivalScene extends TeamUpScene {
  constructor(key = 'Rival') {
    super(key);
  }

  get myCore() {
    return this.startMsg.players.find((p) => p.id === this.net.id)?.core ?? 0;
  }

  create() {
    const start = this.startMsg;
    this.coreSlot = new Map(start.players.map((p) => [p.core, p.slot]));
    this.slotName = new Map(start.players.map((p) => [p.slot, p.id === this.net.id ? 'YOU' : p.name]));
    this.territory = [0, 0, 0, 0];
    this.finalOn = false;
    super.create();
    this.mySlot = this.me ? this.me.slot : 0;

    // Each core glows in its owner's colour
    this.stations.forEach((st, c) => {
      const col = TEAM_COLORS[this.coreSlot.get(c) ?? 0];
      st.ringLit.setTint(col);
      st.aura.setTint(col);
      st.coreGlow.setTint(col);
      st.core.setTint(col);
    });

    // Ownership overlay: one canvas pixel per tile, scaled up (nearest filtering)
    this.owner = new Uint8Array(this.map.count);
    if (this.textures.exists('rival_owner')) this.textures.remove('rival_owner');
    this.ownerTex = this.textures.createCanvas('rival_owner', MAP_W, MAP_H);
    this.ownerCtx = this.ownerTex.getContext();
    this.ownerImg = this.add.image(0, 0, 'rival_owner').setOrigin(0).setScale(TILE).setAlpha(0.34).setDepth(DEPTH.tiles + 0.3);
    this.borderGfx = this.add.graphics().setDepth(DEPTH.tiles + 0.4);
    this.ownerDirty = true;
    for (let i = 0; i < this.map.count; i++) {
      if (this.map.terrain[i] !== 'plaza') continue;
      const slot = this.coreSlot.get(this.nearestCore(i));
      if (slot !== undefined) this.paintOwner(i, slot + 1);
    }

    // The Prism: a big rainbow pixel
    this.prismGlow = this.add.image(0, 0, 'softglow').setBlendMode('ADD').setScale(1.4).setAlpha(0.7).setVisible(false).setDepth(DEPTH.collectible);
    this.prismView = this.add.image(0, 0, 'px').setScale(2.4).setVisible(false).setDepth(DEPTH.collectible + 1);
    this.prismRing = this.add.image(0, 0, 'ring').setBlendMode('ADD').setScale(0.5).setAlpha(0.6).setVisible(false).setDepth(DEPTH.collectible);
    this.prism = null;
  }

  // Colour of owner id o (classic Rival: owner id = colour slot + 1)
  ownerColor(o) {
    return TEAM_COLORS[o - 1];
  }

  nearestCore(i) {
    const tx = (i % MAP_W) + 0.5;
    const ty = Math.floor(i / MAP_W) + 0.5;
    let best = 0;
    let bd = Infinity;
    this.stationTiles.forEach((s, c) => {
      const d = Math.hypot(tx - s.tx, ty - s.ty);
      if (d < bd) {
        bd = d;
        best = c;
      }
    });
    return best;
  }

  introBanner() {
    const col = css(TEAM_COLORS[this.startMsg.players.find((p) => p.id === this.net.id)?.slot ?? 0]);
    bus.emit(EV.BANNER, { title: 'RIVAL', sub: 'One hit and you are out · dash into rivals or make them hit your tail to take their pixels', color: col, small: true });
  }

  homeStations() {
    return this.stations ? [this.stations[this.myCore]].filter(Boolean) : [];
  }

  loadFor(st) {
    return rivalLoad(st.colors.length, st.prism);
  }

  avatarOpts() {
    return { capacity: RIVAL.capacity, tailFirst: RIVAL.tailFirst, tailGap: RIVAL.tailGap, body: true, hearts: false };
  }

  get capacity() {
    return RIVAL.capacity;
  }

  // No hearts in Rival: one hit knocks you out
  get maxLives() {
    return 0;
  }

  // Minimap colour for a tile: owned tiles take on their owner's colour
  tileCss(i, state) {
    const o = this.owner ? this.owner[i] : 0;
    if (state === 1 && o) return mixCss(TERRAIN_CSS[this.map.terrain[i]], css(this.ownerColor(o)), 0.65);
    return null;
  }

  paintOwner(i, o) {
    this.owner[i] = o;
    const x = i % MAP_W;
    const y = Math.floor(i / MAP_W);
    if (o) {
      this.ownerCtx.fillStyle = css(this.ownerColor(o));
      this.ownerCtx.fillRect(x, y, 1, 1);
    } else this.ownerCtx.clearRect(x, y, 1, 1);
    this.ownerDirty = true;
  }

  // ------------------------------------------------------------ snapshots

  applyExtra(s) {
    if (s.mt) this.matchTime = s.mt;
    if (s.tr) this.territory = s.tr;
    this.finalOn = !!s.fn;
    for (const i of s.tc) this.paintOwner(i, 0);
    const fresh = [];
    const tw = s.tw || [];
    for (let k = 0; k < tw.length; k += 2) {
      const i = tw[k];
      const o = tw[k + 1];
      const prev = this.owner[i];
      this.paintOwner(i, o);
      if (!o) continue;
      if (this.recon.state[i] !== 1) fresh.push(i);
      else {
        // Ownership flipped on restored ground: refresh the minimap and spark the tile
        bus.emit(EV.TILE, i, 1);
        if (prev && prev !== o && Math.random() < 0.5) {
          const c = this.map.tileCenter(i);
          if (this.inView(c.x, c.y)) {
            this.burst.setParticleTint(this.ownerColor(o));
            this.burst.explode(2, c.x, c.y);
          }
        }
      }
    }
    if (fresh.length) this.recon.applyRestored(fresh);
    this.prism = s.pz ? { x: s.pz[0], y: s.pz[1], carrier: s.pz[2] } : null;
  }

  nameOf(id) {
    if (id === this.myId) return 'YOU';
    return this.avatars.get(id)?.name || 'RIVAL';
  }

  handleEvent(ev, players) {
    const [type, a, b, c, d, e] = ev;
    const av = this.avatars.get(a);
    const mine = a === this.myId;
    switch (type) {
      case 'down': {
        // a knocked out by b (0 = a monster) with how = 'dash' | 'tail' | 'monster'; b took c pixels
        const killer = b ? this.avatars.get(b) : null;
        const how = d;
        if (av) {
          this.burst.setParticleTint(av.color);
          this.burst.explode(40, av.x, av.y);
          if (this.inView(av.x, av.y)) {
            this.shockwave(av.x, av.y, killer ? killer.color : 0xff3355, 1.8, 420);
            const label = how === 'tail' ? 'HIT A TAIL!' : how === 'dash' ? 'TAKEN OUT!' : 'KNOCKED OUT!';
            this.floatText(av.x, av.y - 30, killer && c ? `${label} +${c}` : label, killer ? css(killer.color) : '#ff3355', 14);
            if (killer && c) {
              const cols = killer.colors.slice(-c);
              for (let k = 0; k < Math.min(c, 12); k++) {
                const col = PIXEL_COLORS[cols[k] ?? 0];
                this.time.delayedCall(k * 35, () => this.flyPixel(av.x, av.y - 10, { x: killer.x, y: killer.y + 16 }, col));
              }
            }
          }
        }
        audio.shatter();
        if (mine) {
          this.shake(260, 0.012);
          const why = how === 'tail' ? `You hit ${this.nameOf(b)}'s tail` : how === 'dash' ? `${this.nameOf(b)} dashed into you` : 'A monster got you';
          const loss = killer ? (c ? `They took your ${c} pixel${c > 1 ? 's' : ''}` : 'You had nothing to take') : 'Your pixels dropped where you fell';
          bus.emit(EV.BANNER, { title: 'KNOCKED OUT', sub: `${why} · ${loss} · back at your core in ${RIVAL.respawn} s`, color: killer ? css(killer.color) : '#ff3355', small: true });
        } else if (b === this.myId) {
          audio.stun();
          this.shake(140, 0.006);
          bus.emit(EV.TOAST, { title: `YOU TOOK OUT ${this.nameOf(a)}`, text: c ? `+${c} pixels on your tail. Bring them home!` : 'They had no pixels on them', color: av ? css(av.color) : '#3ef6ff' });
        } else if (av) {
          bus.emit(EV.TOAST, { title: `${av.name} IS OUT`, text: killer ? `${this.nameOf(b)} took ${c} pixels` : 'Their pixels are up for grabs', color: css(av.color) });
        }
        return;
      }
      case 'respawn':
        if (av) this.shockwave(av.x, av.y, av.color, 2, 500);
        if (mine) audio.unlockSkin();
        return;
      case 'milestone':
        this.ambient.setLevel(a);
        audio.milestone(a);
        audio.setProgress(this.recon.percent, a);
        bus.emit(EV.TOAST, { title: `WORLD ${a * 25}% ALIVE`, text: 'The land between the cores is filling up', color: '#3ef6ff' });
        return;
      case 'prism':
        audio.milestone(2);
        this.shockwave(a, b, 0xffffff, 6, 900);
        bus.emit(EV.BANNER, { title: 'THE PRISM', sub: `Center of the map · carry it home for ${RIVAL.prismValue} pixels of ground`, color: '#ffffff', small: true });
        return;
      case 'prismpick':
        audio.unlockSkin();
        if (mine) bus.emit(EV.TOAST, { title: 'YOU HAVE THE PRISM', text: 'It is heavy. Get it to your core before someone checks you!', color: '#ffffff' });
        else if (av) bus.emit(EV.TOAST, { title: `${av.name} HAS THE PRISM`, text: 'Dash into them to knock it loose', color: css(av.color) });
        return;
      case 'prismdrop':
        if (av && this.inView(av.x, av.y)) this.floatText(av.x, av.y - 40, 'PRISM DROPPED!', '#ffffff', 14);
        return;
      case 'prismdep': {
        const st = av ? this.stations[this.startMsg.players.find((p) => p.id === a)?.core ?? 0] : null;
        audio.milestone(3);
        if (st) {
          this.shockwave(st.x, st.y, av.color, 8, 1100);
          this.bigBurst.explode(40, st.x, st.y - 20);
        }
        bus.emit(EV.BANNER, { title: mine ? 'PRISM CAPTURED' : `${this.nameOf(a)} SCORES`, sub: `+${b} tiles of territory`, color: av ? css(av.color) : '#ffffff', small: true });
        return;
      }
      case 'final':
        audio.warning();
        bus.emit(EV.BANNER, { title: 'FINAL 30', sub: 'Every deposit claims double ground!', color: '#ffd34f', small: true });
        return;
      case 'overtime':
        audio.warning();
        this.shake(300, 0.01);
        bus.emit(EV.BANNER, { title: 'SUDDEN DEATH', sub: `Tied! ${RIVAL.overtime} more seconds`, color: '#ff3355', small: true });
        return;
      default:
        super.handleEvent(ev, players);
    }
  }

  handleEnd(msg) {
    if (this.ended) return;
    this.ended = true;
    const sum = msg.summary;
    const iWon = sum.winner === this.myId;
    const win = sum.players.find((p) => p.id === sum.winner);
    Platform.gameplayStop();
    const cam = this.cameras.main;
    cam.removeBounds();
    const fit = Math.min(this.scale.width / (WORLD_W + 120), this.scale.height / (WORLD_H + 120));
    cam.pan(WORLD_W / 2, WORLD_H / 2, 2000, 'Cubic.easeInOut');
    cam.zoomTo(Math.max(0.2, fit), 2400, 'Cubic.easeInOut');
    if (iWon) {
      Platform.happytime();
      audio.victory();
      audio.setMode('victory');
      cam.flash(700, 255, 255, 255, true);
      this.time.addEvent({
        delay: 280,
        repeat: 16,
        callback: () => {
          const pt = this.ambient.randomWorldPoint();
          this.ambient.firework(pt.x, pt.y);
          audio.firework();
        },
      });
    } else {
      audio.gameOver();
      audio.setDucked(true);
    }
    const share = (p) => `${Math.round((p.territory / sum.total) * 100)}% of the map`;
    const banner = !win
      ? { title: 'DRAW', sub: 'Dead even on territory', color: '#ffffff' }
      : iWon
        ? { title: 'YOU WIN', sub: sum.reason === 'domination' ? `Domination: ${share(win)}` : sum.reason === 'forfeit' ? 'Everyone else left' : `Most ground: ${share(win)}`, color: css(TEAM_COLORS[win.slot]) }
        : { title: `${win.name} WINS`, sub: `${share(win)} · you held ${share(sum.players.find((p) => p.id === this.myId) || { territory: 0 })}`, color: css(TEAM_COLORS[win.slot]) };
    bus.emit(EV.BANNER, { ...banner, long: iWon });
    this.time.delayedCall(iWon ? 4800 : 3200, () => bus.emit('teamup-end', sum));
  }

  // ---------------------------------------------------------------- update

  update(time, delta) {
    super.update(time, delta);
    if (!this.hasSnap) return;
    const dt = Math.min(delta / 1000, 0.1);
    if (this.ownerDirty) {
      this.ownerDirty = false;
      this.ownerTex.refresh();
    }

    // Cores show their owner's share of the map
    this.stations.forEach((st, c) => {
      const slot = this.coreSlot.get(c);
      st.setProgress(slot === undefined ? 0 : Math.min(1, (this.territory[slot] / this.map.count) * 2), this.recon.level);
    });

    // Prism: on the ground, or held high above its carrier
    const z = this.prism;
    const vis = !!z;
    [this.prismView, this.prismGlow, this.prismRing].forEach((o) => o.setVisible(vis));
    if (z) {
      const t = time / 1000;
      const carrier = z.carrier ? this.avatars.get(z.carrier) : null;
      const x = carrier ? carrier.x : z.x;
      const y = carrier ? carrier.y - 38 + Math.sin(t * 5) * 2 : z.y + Math.sin(t * 3) * 3;
      const rgb = Phaser.Display.Color.HSVToRGB((t * 0.4) % 1, 0.55, 1);
      const col = Phaser.Display.Color.GetColor(rgb.r, rgb.g, rgb.b);
      this.prismView.setPosition(x, y).setTint(col).setAngle(Math.sin(t * 2) * 12).setDepth(DEPTH.overlay - 2);
      this.prismGlow.setPosition(x, y).setTint(col).setAlpha(0.55 + Math.sin(t * 4) * 0.2);
      this.prismRing.setPosition(x, y).setTint(col).setScale(0.45 + ((t * 0.8) % 1) * 0.5).setAlpha(0.7 - ((t * 0.8) % 1) * 0.7);
    }

    this.drawBorders(dt);
  }

  // Bright edges where two colours meet (only around the camera, a few times a second)
  drawBorders(dt) {
    this.borderT = (this.borderT || 0) - dt;
    if (this.borderT > 0) return;
    this.borderT = 0.25;
    const g = this.borderGfx;
    g.clear();
    const v = this.cameras.main.worldView;
    const tx0 = Math.max(0, Math.floor(v.x / TILE) - 1);
    const ty0 = Math.max(0, Math.floor(v.y / TILE) - 1);
    const tx1 = Math.min(MAP_W - 1, Math.ceil((v.x + v.width) / TILE) + 1);
    const ty1 = Math.min(MAP_H - 1, Math.ceil((v.y + v.height) / TILE) + 1);
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const i = ty * MAP_W + tx;
        const o = this.owner[i];
        if (!o) continue;
        const col = this.ownerColor(o);
        const x = tx * TILE;
        const y = ty * TILE;
        const r = tx + 1 < MAP_W ? this.owner[i + 1] : o;
        const d = ty + 1 < MAP_H ? this.owner[i + MAP_W] : o;
        const l = tx > 0 ? this.owner[i - 1] : o;
        const u = ty > 0 ? this.owner[i - MAP_W] : o;
        g.lineStyle(2, col, 0.85);
        if (r !== o && r) g.lineBetween(x + TILE - 1, y, x + TILE - 1, y + TILE);
        if (d !== o && d) g.lineBetween(x, y + TILE - 1, x + TILE, y + TILE - 1);
        if (l !== o && l) g.lineBetween(x + 1, y, x + 1, y + TILE);
        if (u !== o && u) g.lineBetween(x, y + 1, x + TILE, y + 1);
      }
    }
  }

  hudExtra(s) {
    const total = this.map.count;
    const players = [...this.avatars.values()];
    const ranked = players.map((a) => ({ slot: a.slot, tiles: this.territory[a.slot] || 0 })).sort((x, y) => y.tiles - x.tiles);
    const mine = this.territory[this.mySlot] || 0;
    const myRank = ranked.findIndex((r) => r.slot === this.mySlot) + 1;
    const home = this.stations[this.myCore];
    return {
      percent: mine / total,
      barLabel: `YOUR GROUND · #${myRank || 1} OF ${players.length}`,
      score: mine,
      scoreLabel: 'TILES',
      safe: !!home && !this.me.down && Math.hypot(home.x - this.pred.x, home.y - this.pred.y) < ZONE_RADIUS,
      rival: {
        final: this.finalOn,
        segments: players
          .map((a) => ({ color: css(a.color), share: (this.territory[a.slot] || 0) / total, me: a.id === this.myId }))
          .sort((x, y) => y.share - x.share),
      },
      team: players
        .map((a) => ({
          id: a.id,
          name: a.name,
          slot: a.slot,
          hp: a.hp,
          down: a.down,
          me: a.id === this.myId,
          state: `${Math.round(((this.territory[a.slot] || 0) / total) * 100)}%${a.down ? ' · OUT' : ''}${this.prism && this.prism.carrier === a.id ? ' ◆' : ''}`,
          tiles: this.territory[a.slot] || 0,
        }))
        .sort((x, y) => y.tiles - x.tiles),
    };
  }

  minimapData() {
    const d = super.minimapData();
    // Every tail as a line in its owner's colour
    d.tails = [...this.avatars.values()]
      .filter((a) => !a.down && a.colors.length > 0)
      .map((a) => ({ color: css(a.color), pts: [{ x: a.x, y: a.y }, ...a.trail.filter((t) => t.visible).map((t) => ({ x: t.x, y: t.y }))] }));
    d.stations = this.stations.map((s, c) => ({ x: s.x, y: s.y, color: css(TEAM_COLORS[this.coreSlot.get(c) ?? 0]) }));
    if (this.prism) {
      const carrier = this.prism.carrier ? this.avatars.get(this.prism.carrier) : null;
      d.prism = carrier ? { x: carrier.x, y: carrier.y } : { x: this.prism.x, y: this.prism.y };
    }
    return d;
  }
}
