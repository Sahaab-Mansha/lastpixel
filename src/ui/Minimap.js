// Minimap: shows the world being rebuilt tile by tile, plus the player,
// enemies, loose pixels and danger zones.

import { MAP_W, MAP_H, TILE, TERRAIN_CSS } from '../config.js';
import { bus, EV } from '../core/Events.js';

const VOID = '#0e1222';
const CORRUPT = '#7a2ad0';

export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.base = document.createElement('canvas');
    this.base.width = MAP_W;
    this.base.height = MAP_H;
    this.bctx = this.base.getContext('2d');
    this.scene = null;
    this.timer = 0;
    bus.on(EV.TILE, (i, s) => this.setTile(i, s));
  }

  attach(scene) {
    this.scene = scene;
    const { map, recon } = scene;
    this.map = map;
    this.bctx.fillStyle = VOID;
    this.bctx.fillRect(0, 0, MAP_W, MAP_H);
    for (let i = 0; i < map.count; i++) if (recon.state[i]) this.setTile(i, recon.state[i]);
  }

  detach() {
    this.scene = null;
  }

  setTile(i, state) {
    if (!this.scene || !this.map) return;
    const custom = this.scene.tileCss ? this.scene.tileCss(i, state) : null;
    this.bctx.fillStyle = custom || (state === 1 ? TERRAIN_CSS[this.map.terrain[i]] : state === 2 ? CORRUPT : VOID);
    this.bctx.fillRect(i % MAP_W, Math.floor(i / MAP_W), 1, 1);
  }

  draw() {
    if (!this.scene || !this.scene.sys.isActive()) return;
    const c = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const sx = w / (MAP_W * TILE);
    const sy = h / (MAP_H * TILE);
    c.imageSmoothingEnabled = false;
    c.globalAlpha = 1;
    c.drawImage(this.base, 0, 0, w, h);
    const data = this.scene.minimapData();

    c.fillStyle = 'rgba(255,255,255,0.75)';
    for (const p of data.pixels) c.fillRect(Math.round(p.x * sx), Math.round(p.y * sy), 2, 2);

    for (const hz of data.hazards) {
      c.fillStyle = hz.phase === 'warn' ? 'rgba(255,42,109,0.35)' : 'rgba(255,42,109,0.7)';
      c.beginPath();
      c.arc(hz.x * sx, hz.y * sy, Math.max(3, hz.r * sx), 0, Math.PI * 2);
      c.fill();
    }

    if (data.heart) {
      c.fillStyle = Math.floor(performance.now() / 250) % 2 ? '#ff3355' : '#ffffff';
      c.fillRect(Math.round(data.heart.x * sx) - 3, Math.round(data.heart.y * sy) - 3, 6, 6);
    }

    // home power-ups (blinking diamonds)
    if (data.powers && Math.floor(performance.now() / 300) % 2) {
      for (const p of data.powers) {
        c.fillStyle = p.css;
        const x = Math.round(p.x * sx);
        const y = Math.round(p.y * sy);
        c.beginPath();
        c.moveTo(x, y - 4);
        c.lineTo(x + 4, y);
        c.lineTo(x, y + 4);
        c.lineTo(x - 4, y);
        c.fill();
      }
    }

    // core / stations
    c.lineWidth = 1.5;
    for (const s of data.stations || [{ x: (MAP_W * TILE) / 2, y: (MAP_H * TILE) / 2 }]) {
      c.strokeStyle = s.color || '#3ef6ff';
      c.beginPath();
      c.arc(s.x * sx, s.y * sy, 5, 0, Math.PI * 2);
      c.stroke();
    }

    // Rival: the Prism (blinking rainbow square)
    if (data.prism) {
      c.fillStyle = `hsl(${(performance.now() / 6) % 360},90%,75%)`;
      const blink = Math.floor(performance.now() / 200) % 2 ? 8 : 6;
      c.fillRect(Math.round(data.prism.x * sx) - blink / 2, Math.round(data.prism.y * sy) - blink / 2, blink, blink);
    }

    // Rival: tails
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const t of data.tails || []) {
      c.strokeStyle = t.color;
      c.lineWidth = 3;
      c.beginPath();
      t.pts.forEach((p, i) => (i ? c.lineTo(p.x * sx, p.y * sy) : c.moveTo(p.x * sx, p.y * sy)));
      c.stroke();
    }

    for (const t of data.teammates || []) {
      c.fillStyle = t.down ? '#59607e' : t.color;
      c.fillRect(Math.round(t.x * sx) - 3, Math.round(t.y * sy) - 3, 6, 6);
    }

    for (const e of data.enemies) {
      if (!e.alive) continue;
      c.fillStyle = e.kind === 'chaser' ? '#ff3355' : e.kind === 'glitch' ? '#c06bff' : '#ff2a6d';
      const s = e.kind === 'destroyer' ? 7 : 4;
      c.fillRect(Math.round(e.x * sx - s / 2), Math.round(e.y * sy - s / 2), s, s);
    }

    const v = data.view;
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = 1;
    c.strokeRect(v.x * sx, v.y * sy, v.width * sx, v.height * sy);

    const p = data.player;
    if (p.alive) {
      c.fillStyle = '#3ef6ff';
      c.shadowColor = '#3ef6ff';
      c.shadowBlur = 6;
      c.fillRect(Math.round(p.x * sx) - 3, Math.round(p.y * sy) - 3, 6, 6);
      c.shadowBlur = 0;
    }
  }
}
