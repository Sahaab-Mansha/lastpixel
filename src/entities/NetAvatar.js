// Visual for a networked player (local or remote): body, colour ring, name tag,
// HP pips, carried-pixel trail and the downed / revive state.

import Phaser from 'phaser';
import { DEPTH, PLAYER, PIXEL_COLORS, POWER_BY_CODE, sortDepth } from '../config.js';
import { PowerAura } from '../systems/HomePowers.js';
import { TEXT_RES } from '../scenes/camera.js';
import { TEAM_COLORS, TEAM_NAMES, PLAYER_HP, TailPath } from '../net/sim/shared.js';

// Default trail layout (Team Up); Rival passes its own so the drawn tail
// matches the server's tail-crash positions.
const TAIL = { capacity: PLAYER.capacity, tailFirst: 14, tailGap: 14, body: false, hearts: true };

export class NetAvatar {
  constructor(scene, info, isMe, opts = {}) {
    this.opts = { ...TAIL, ...opts };
    this.scene = scene;
    this.id = info.id;
    this.slot = info.slot;
    this.name = info.name;
    this.isMe = isMe;
    this.color = TEAM_COLORS[info.slot];
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.fx = 1;
    this.time = Math.random() * 5;
    this.hp = PLAYER_HP;
    this.down = false;
    this.revive = 0;
    this.colors = [];
    this.dashing = false;
    this.invuln = 0;

    this.ring = scene.add.ellipse(0, 0, 30, 12).setStrokeStyle(2, this.color, 0.9).setDepth(DEPTH.collectible - 1);
    this.glow = scene.add.image(0, 0, 'glow').setTint(this.color).setBlendMode('ADD').setScale(1.6).setAlpha(0.5);
    this.view = scene.add.image(0, 0, `player_team${info.slot}`);
    this.tag = scene.add
      .text(0, 0, isMe ? 'YOU' : this.name, {
        fontFamily: '"Courier New", ui-monospace, monospace',
        fontStyle: 'bold',
        fontSize: '11px',
        color: '#' + this.color.toString(16).padStart(6, '0'),
        stroke: '#05060c',
        strokeThickness: 3,
      })
      .setOrigin(0.5, 1)
      .setResolution(TEXT_RES)
      .setDepth(DEPTH.overlay - 1);
    this.pips = scene.add.graphics().setDepth(DEPTH.overlay - 1);
    this.reviveGfx = scene.add.graphics().setDepth(DEPTH.overlay - 1);
    // Rival: a glowing body line in the owner's colour makes every tail readable
    this.tailGfx = scene.add.graphics().setDepth(DEPTH.trail - 0.5);
    this.trail = [];
    for (let i = 0; i < this.opts.capacity; i++) this.trail.push(scene.add.image(0, 0, 'px').setScale(this.opts.body ? 0.85 : 0.7).setVisible(false).setDepth(DEPTH.trail));
    this.path = new TailPath(this.opts.tailFirst + this.opts.tailGap * this.opts.capacity + 8);
    this.placed = false;
    // Remote players: the tail is rebuilt from the exact server positions in each
    // snapshot, so network jitter in the smoothed on-screen position can't fold it
    this.srvPath = new TailPath(this.opts.tailFirst + this.opts.tailGap * this.opts.capacity + 120);
    this.power = null;
    this.powerT = 0;
    this.aura = new PowerAura(scene);
  }

  get teamName() {
    return TEAM_NAMES[this.slot];
  }

  setState(s) {
    if (!this.isMe && !s.down && s.x !== undefined) this.srvPath.push(s.x, s.y);
    this.hp = s.hp;
    this.colors = s.colors;
    this.invuln = s.invuln;
    this.dashing = s.dashT > 0;
    this.revive = s.revive;
    this.prism = s.prism ? 1 : 0;
    this.power = POWER_BY_CODE[s.power] || null;
    this.powerT = s.powerT;
    if (s.down !== this.down) {
      this.down = s.down;
      this.view.setTexture(this.down ? 'player_down' : `player_team${this.slot}`);
    }
  }

  place(x, y, vx, fx) {
    if (!this.placed) {
      this.placed = true;
      this.path.reset(x, y);
    }
    this.x = x;
    this.y = y;
    this.vx = vx;
    if (Math.abs(fx) > 0.2) this.fx = fx;
  }

  update(dt) {
    this.time += dt;
    const { x, y } = this;
    const v = this.view;
    const moving = Math.abs(this.vx) > 30 && !this.down;
    const hop = moving ? Math.abs(Math.sin(this.time * 14)) * 3 : 0;
    v.setPosition(x, y - hop).setDepth(sortDepth(y)).setFlipX(this.fx < 0);
    v.setScale(this.dashing ? 1.25 : 1, this.dashing ? 0.8 : 1);
    v.setAlpha(this.down ? 0.75 : this.invuln > 0 && Math.floor(this.time * 18) % 2 ? 0.35 : 1);
    v.setAngle(this.down ? 90 : 0);
    this.ring.setPosition(x, y + 12);
    this.glow.setPosition(x, y).setDepth(v.depth - 0.01).setAlpha(this.down ? 0.15 : this.dashing ? 0.9 : 0.5);
    this.tag.setPosition(x, y - 20);
    if (this.powerT > 0) this.powerT -= dt;
    this.aura.update(dt, x, y, this.down ? null : this.power, this.powerT, v.depth);

    // HP pips above the name
    const g = this.pips;
    g.clear();
    if (!this.down && this.opts.hearts) {
      for (let i = 0; i < PLAYER_HP; i++) {
        g.fillStyle(i < this.hp ? 0xff3355 : 0x2a2f48, 1);
        g.fillRect(x - 10 + i * 8, y - 36, 6, 4);
      }
    }
    // Revive progress ring
    const r = this.reviveGfx;
    r.clear();
    if (this.down) {
      r.lineStyle(3, 0x05060c, 0.6).strokeCircle(x, y, 22);
      r.lineStyle(3, this.color, 0.4 + Math.sin(this.time * 6) * 0.3).strokeCircle(x, y, 26);
      if (this.revive > 0) {
        r.lineStyle(4, 0x5dff7a, 1);
        r.beginPath();
        r.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * this.revive) / 100);
        r.strokePath();
      }
    }

    // Carried trail
    this.path.push(x, y);
    // Remote tails follow the server path, offset by how far the smoothed
    // avatar is behind the newest snapshot
    const remote = this.opts.body && !this.isMe && this.srvPath.pts.length > 0;
    const head = remote ? this.srvPath.pts[0] : null;
    const lead = remote ? Math.min(80, Math.hypot(head.x - x, head.y - y)) : 0;
    const at = (d) => (remote ? this.srvPath.at(lead + d) : this.path.at(d));
    for (let i = 0; i < this.trail.length; i++) {
      const t = this.trail[i];
      const c = this.colors[i];
      if (c === undefined) {
        t.setVisible(false);
        continue;
      }
      const h = at(this.opts.tailFirst + i * this.opts.tailGap);
      const k = Math.min(1, dt * 18);
      if (!t.visible) t.setPosition(x, y - 10);
      t.setVisible(true)
        .setTint(PIXEL_COLORS[c])
        .setPosition(t.x + (h.x - t.x) * k, t.y + (h.y - 10 + Math.sin(this.time * 6 + i) * 2 - t.y) * k);
    }
    this.drawBody();
  }

  drawBody() {
    const g = this.tailGfx;
    g.clear();
    const n = Math.min(this.colors.length, this.trail.length);
    if (!this.opts.body || this.down || !n) return;
    // From the first tail pixel back (the band would cover the player's sprite)
    const pts = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const { x, y } = this.trail[i];
      pts.push({ x, y });
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    // Off screen: nothing to draw (a 10-player room has up to 400 tail points)
    const view = this.scene.cameras.main.worldView;
    if (x1 < view.x - 20 || x0 > view.right + 20 || y1 < view.y - 20 || y0 > view.bottom + 20) return;
    // Round joints only where the path really turns, plus both ends
    const joints = [pts[0]];
    for (let i = 1; i < n - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
      if (Math.abs(Math.atan2(cross, dot)) > 0.3) joints.push(b);
    }
    if (n > 1) joints.push(pts[n - 1]);
    const line = (w, col, a) => {
      if (n > 1) {
        g.lineStyle(w, col, a);
        g.beginPath();
        g.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < n; i++) g.lineTo(pts[i].x, pts[i].y);
        g.strokePath();
      }
      g.fillStyle(col, a);
      for (const p of joints) g.fillCircle(p.x, p.y, w / 2);
    };
    // Wider than the tail pixels so the owner's colour shows around them. A
    // white outline keeps it readable on ground of the same colour; rival
    // tails blink it as a warning.
    const pulse = 0.25 + Math.sin(this.time * 5) * 0.08;
    const edge = this.isMe ? 0.45 : 0.55 + Math.abs(Math.sin(this.time * 6)) * 0.45;
    line(30, this.color, pulse);
    line(22, 0xffffff, edge);
    line(19, 0x05060c, 0.85);
    line(15, this.color, 0.95);
  }

  trailPos(i) {
    const t = this.trail[i];
    return t && t.visible ? { x: t.x, y: t.y } : { x: this.x, y: this.y };
  }

  destroy() {
    [this.ring, this.glow, this.view, this.tag, this.pips, this.reviveGfx, this.tailGfx, ...this.trail].forEach((o) => o.destroy());
    this.aura.destroy();
  }
}

export const lerp = Phaser.Math.Linear;
