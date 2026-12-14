// Balance check: a simple bot plays real-time runs and reports how far it gets.
// It collects nearby pixels, returns to the core when loaded, repairs nearby
// corruption, dashes into chasers and flees danger zones.
//
// Usage: npm run build && node tests/bot.mjs   (RUNS=2 DURATION=300)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const RUNS = Number(process.env.RUNS || 2);
const DURATION = Number(process.env.DURATION || 300);
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(root, url === '/' ? 'index.html' : url);
  if (!file.startsWith(root) || !fs.existsSync(file)) return res.writeHead(404).end();
  const ext = path.extname(file);
  res.writeHead(200, { 'Content-Type': ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css' : 'text/html' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--mute-audio'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.__lastPixel?.game.scene.isActive('Menu'));

function installBot() {
  const g = window.__lastPixel.game.scene.getScene('Game');
  const inp = g.inputSys;
  window.__hits = [];
  g.__origDamage = g.__origDamage || g.damagePlayer;
  const orig = g.__origDamage.bind(g);
  g.damagePlayer = (x, y, e) => {
    window.__hits.push(`${e ? e.kind : 'hazard'}@${Math.round(g.recon.percent * 100)}%`);
    orig(x, y, e);
  };
  inp.update = function (player) {
    const core = g.core;
    const enemies = g.director.enemies.filter((e) => e.alive && e.spawnTime <= 0);
    let tx = 0;
    let ty = 0;
    // Target
    let target = null;
    const distCore = Math.hypot(core.x - player.x, core.y - player.y);
    const heart = g.hearts.position;
    if (heart && player.lives < 3 && Math.hypot(heart.x - player.x, heart.y - player.y) < 700) target = heart;
    else if (player.carried.length >= 20 || (player.carried.length >= 8 && distCore < 260)) target = core;
    else if (g.recon.corrupted.size) {
      // repair nearby corruption
      let best = null;
      let bd = 260;
      for (const i of g.recon.corrupted) {
        const c = g.map.tileCenter(i);
        const d = Math.hypot(c.x - player.x, c.y - player.y);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (best) target = best;
    }
    if (!target) {
      let best = null;
      let bs = Infinity;
      for (const it of g.collectibles.items) {
        let s = Math.hypot(it.x - player.x, it.y - player.y);
        for (const e of enemies) if (Math.hypot(it.x - e.x, it.y - e.y) < 90) s += 250;
        if (s < bs) {
          bs = s;
          best = it;
        }
      }
      target = best || core;
    }
    tx = target.x - player.x;
    ty = target.y - player.y;
    let d = Math.hypot(tx, ty) || 1;
    tx /= d;
    ty /= d;
    // Threat avoidance
    for (const e of enemies) {
      if (e.stunned) continue;
      const dx = player.x - e.x;
      const dy = player.y - e.y;
      const de = Math.hypot(dx, dy) || 1;
      const range = e.kind === 'destroyer' ? 170 : 120;
      if (de < range) {
        const w = (1 - de / range) * 2.2;
        tx += (dx / de) * w;
        ty += (dy / de) * w;
      }
      if (e.kind !== 'destroyer' && de < 70 && player.dashReady) {
        this.move.set(-dx, -dy).normalize();
        this.dashQueued = true;
      }
    }
    for (const h of g.hazards.list) {
      const dx = player.x - h.x;
      const dy = player.y - h.y;
      const dh = Math.hypot(dx, dy) || 1;
      if (dh < h.r + 30) {
        tx += (dx / dh) * 3;
        ty += (dy / dh) * 3;
      }
    }
    d = Math.hypot(tx, ty) || 1;
    if (!this.dashQueued) this.move.set(tx / d, ty / d);
  };
}

const results = [];
for (let run = 0; run < RUNS; run++) {
  await page.evaluate(() => window.__lastPixel.app.start());
  await page.waitForFunction(() => window.__lastPixel.state === 'playing');
  await page.evaluate(installBot);
  const t0 = Date.now();
  let last = 0;
  const marks = {};
  while (Date.now() - t0 < DURATION * 1000) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = await page.evaluate(() => {
      const g = window.__lastPixel.game.scene.getScene('Game');
      return {
        state: window.__lastPixel.state,
        t: g.run.time,
        pct: g.recon.percent,
        lives: g.player.lives,
        score: g.run.score,
        enemies: g.director.enemies.length,
        fps: g.game.loop.actualFps,
        hits: g.run.hitsTaken,
        stuns: g.run.stuns,
        corrupted: g.recon.corrupted.size,
      };
    });
    if (s.state === 'paused') await page.evaluate(() => window.__lastPixel.app.resume());
    for (const m of [0.25, 0.5, 0.75]) if (s.pct >= m && !marks[m]) marks[m] = s.t.toFixed(0) + 's';
    if (s.t - last >= 20) {
      last = s.t;
      console.log(
        `run ${run + 1} t=${s.t.toFixed(0)}s ${(s.pct * 100).toFixed(0)}% lives=${s.lives} hits=${s.hits} stuns=${s.stuns} corrupt=${s.corrupted} enemies=${s.enemies} score=${s.score} fps=${s.fps.toFixed(0)}`
      );
    }
    if (s.state === 'ended') {
      console.log('hits:', (await page.evaluate(() => window.__hits)).join(' '));
      results.push({ run: run + 1, outcome: s.pct >= 1 ? 'WON' : 'DIED', time: s.t.toFixed(0), pct: (s.pct * 100).toFixed(0), marks });
      break;
    }
    if (Date.now() - t0 >= DURATION * 1000) results.push({ run: run + 1, outcome: 'TIMEOUT', time: s.t.toFixed(0), pct: (s.pct * 100).toFixed(0), marks });
  }
}
console.table(results);
if (errors.length) console.log('PAGE ERRORS:', errors);
await browser.close();
server.close();
