// Renders the app icon and splash art (the cyan "Last Light" pixel hero on the
// void) into assets/, using headless Chrome. Then run:
//   npx capacitor-assets generate --android
// to produce every Android size (done by `npm run android:icons`).

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'assets');
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setContent('<html><body style="margin:0;background:transparent"></body></html>');

const render = (opts) =>
  page.evaluate((o) => {
    const MAP = ['..BBBB..', '.BHHBBB.', 'BHBBBBBD', 'BBWEBWED', 'BBEEBEED', 'BBBBBBBD', '.BBBBDD.', '..D..D..'];
    const PIXELS = ['#ff4fd8', '#ffe14f', '#4fff8a', '#4fb8ff', '#ff8a3d', '#a6ff4f', '#ff5e7a', '#c37bff'];
    const pal = { B: '#3ef6ff', H: '#9ffbff', D: '#228a8f', E: '#0a0c18', W: '#ffffff' };
    const c = document.createElement('canvas');
    c.width = o.w;
    c.height = o.h;
    const g = c.getContext('2d');
    const cx = o.w / 2, cy = o.h / 2;
    if (o.bg) {
      g.fillStyle = '#080A12';
      g.fillRect(0, 0, o.w, o.h);
      // faint pixel grid
      g.fillStyle = 'rgba(62,246,255,0.05)';
      const step = o.grid;
      for (let x = (cx % step) - step / 2; x < o.w; x += step) for (let y = (cy % step) - step / 2; y < o.h; y += step) g.fillRect(x, y, step * 0.08, step * 0.08);
    }
    if (o.hero) {
      const s = o.scale;
      // glow
      const r = s * 6.5;
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, 'rgba(62,246,255,0.55)');
      grad.addColorStop(0.45, 'rgba(62,246,255,0.18)');
      grad.addColorStop(1, 'rgba(62,246,255,0)');
      g.fillStyle = grad;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
      // orbiting pixels
      if (o.pixels) {
        PIXELS.forEach((col, i) => {
          const a = (i / PIXELS.length) * Math.PI * 2 - Math.PI / 2 + 0.3;
          const d = s * (5.2 + (i % 2) * 0.6);
          const px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d;
          const ps = s * 0.85;
          g.shadowColor = col;
          g.shadowBlur = s * 0.8;
          g.fillStyle = col;
          g.fillRect(Math.round(px - ps / 2), Math.round(py - ps / 2), Math.round(ps), Math.round(ps));
        });
        g.shadowBlur = 0;
      }
      const ox = Math.round(cx - 4 * s), oy = Math.round(cy - 4 * s);
      MAP.forEach((row, y) => {
        for (let x = 0; x < 8; x++) {
          const col = pal[row[x]];
          if (!col) continue;
          g.fillStyle = col;
          g.fillRect(ox + x * s, oy + y * s, s, s);
        }
      });
    }
    if (o.title) {
      g.fillStyle = '#3ef6ff';
      g.shadowColor = '#3ef6ff';
      g.shadowBlur = 30;
      g.font = `bold ${o.title}px "Courier New", monospace`;
      g.textAlign = 'center';
      g.fillText('THE LAST PIXEL', cx, cy + o.scale * 9.5);
    }
    return c.toDataURL('image/png').split(',')[1];
  }, opts);

const files = {
  'icon-only.png': { w: 1024, h: 1024, bg: true, grid: 64, hero: true, scale: 72, pixels: true },
  // Adaptive icon: launchers crop to a circle / squircle, keep the hero inside the middle 60%
  'icon-foreground.png': { w: 1024, h: 1024, bg: false, hero: true, scale: 50, pixels: true },
  'icon-background.png': { w: 1024, h: 1024, bg: true, grid: 64 },
  'splash.png': { w: 2732, h: 2732, bg: true, grid: 96, hero: true, scale: 64, pixels: true, title: 96 },
  'splash-dark.png': { w: 2732, h: 2732, bg: true, grid: 96, hero: true, scale: 64, pixels: true, title: 96 },
};
for (const [name, opts] of Object.entries(files)) {
  writeFileSync(path.join(out, name), Buffer.from(await render(opts), 'base64'));
  console.log(`assets/${name}`);
}
await browser.close();
