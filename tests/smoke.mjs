// End-to-end smoke test: serves the production build, drives the game in
// headless Chrome and checks the core loop (move, collect, deposit,
// reconstruction milestones, enemies, damage, pause, game over, victory).
//
// Usage: npm run build && npm test   (CHROME=/path/to/chrome to override,
// SHOTS=/some/dir to save screenshots)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const shots = process.env.SHOTS || null;
const chrome = process.env.CHROME || '/usr/bin/google-chrome';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(root, url === '/' ? 'index.html' : url);
  if (!file.startsWith(root) || !fs.existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: process.env.SOFTWARE_GL
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required']
    : ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--autoplay-policy=no-user-gesture-required'],
});

const errors = [];
let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? '  ok ' : '  FAIL'} ${msg}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(page, name) {
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
}

async function openPage(width, height, mobile = false) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__lastPixel && window.__lastPixel.game.scene.isActive('Menu'), { timeout: 15000 });
  await sleep(1500);
  return page;
}

const G = (fn, ...args) => `(${fn})(window.__lastPixel.game.scene.getScene('Game'), ...${JSON.stringify(args)})`;

async function startGame(page) {
  await page.click('#screen-menu [data-action="modes"]');
await page.waitForSelector('#screen-modes.active, #screen-modes:not(.hidden)', { timeout: 3000 }).catch(() => {});
await page.click('#screen-modes [data-action="setup"]');
  await sleep(250);
  await page.click('#screen-setup [data-action="start"]');
  await page.waitForFunction(() => window.__lastPixel.state === 'playing', { timeout: 10000 });
  await sleep(300);
}

// ---------------------------------------------------------------- desktop
console.log('Desktop 1280x720');
let page = await openPage(1280, 720);
await shot(page, '01-menu');
check(await page.$eval('#screen-menu', (e) => !e.classList.contains('hidden')), 'main menu visible');

for (const name of ['howto', 'skins', 'settings']) {
  await page.click(`#screen-menu [data-action="${name}"]`);
  await sleep(250);
  check(await page.$eval(`#screen-${name}`, (e) => !e.classList.contains('hidden')), `${name} screen opens`);
  await shot(page, `02-${name}`);
  await page.click(`#screen-${name} [data-action="back"]`);
  await sleep(150);
}

await startGame(page);
await sleep(800);
await shot(page, '03-game-start');
let s = await page.evaluate(G((g) => ({ x: g.player.x, y: g.player.y, pixels: g.collectibles.count, pct: g.recon.percent })));
check(s.pixels >= 95, `~100 pixels scattered (${s.pixels})`);
check(s.pct > 0 && s.pct < 0.03, `starts nearly destroyed (${(s.pct * 100).toFixed(1)}%)`);

// Keep enemies from interfering with the deterministic checks below
await page.evaluate(G((g) => (g.player.invuln = 999)));

// Movement
await page.keyboard.down('d');
await sleep(600);
await page.keyboard.up('d');
let s2 = await page.evaluate(G((g) => ({ x: g.player.x, y: g.player.y })));
check(s2.x - s.x > 60, `player moves right with D (${Math.round(s2.x - s.x)}px)`);

// Dash
const before = await page.evaluate(G((g) => g.player.x));
await page.keyboard.down('ArrowLeft');
await sleep(50);
await page.keyboard.press('Space');
await sleep(250);
await page.keyboard.up('ArrowLeft');
const dashState = await page.evaluate(G((g) => ({ x: g.player.x, cd: g.player.dashCooldown })));
check(before - dashState.x > 80 && dashState.cd > 0, `dash moves fast and starts cooldown (${Math.round(before - dashState.x)}px)`);

// Collect: drop a pixel right next to the player (outside the core zone)
const collected = await page.evaluate(
  G((g) => {
    g.player.sprite.setPosition(g.core.x + 320, g.core.y);
    g.player.body.reset(g.core.x + 320, g.core.y);
    g.player.vel.set(0, 0);
    for (let i = 0; i < 3; i++) g.collectibles.spawn(g.player.x + 4 + i * 3, g.player.y);
    return true;
  })
);
await sleep(500);
let carried = await page.evaluate(G((g) => g.player.carried.length));
check(collected && carried >= 3, `pixels collected on touch (${carried} carried)`);

// Capacity
await page.evaluate(
  G((g) => {
    while (g.player.carried.length < 20) g.player.addPixel(0xff4fd8);
    g.collectibles.spawn(g.player.x + 2, g.player.y);
  })
);
await sleep(300);
carried = await page.evaluate(G((g) => g.player.carried.length));
check(carried === 20, `capacity capped at 20 (${carried})`);
await shot(page, '04-carrying');

// Deposit at the core
await page.evaluate(
  G((g) => {
    g.director.enemies.forEach((e) => e.sprite.setPosition(80, 80));
    g.player.sprite.setPosition(g.core.x, g.core.y + 30);
    g.player.body.reset(g.core.x, g.core.y + 30);
  })
);
await sleep(2200);
s = await page.evaluate(G((g) => ({ carried: g.player.carried.length, pct: g.recon.percent, dep: g.run.deposited, score: g.run.score })));
check(s.carried === 0 && s.dep >= 20, `deposit empties carry (${s.dep} deposited)`);
check(s.pct > 0.05, `reconstruction rises (${(s.pct * 100).toFixed(1)}%)`);
await shot(page, '05-after-deposit');

// Milestones via deposits
for (const target of [0.26, 0.51, 0.76]) {
  await page.evaluate(
    G(
      (g, t) => {
        g.player.invuln = 99;
        while (g.recon.percent < t) {
          g.player.addPixel(0x4fff8a);
          g.onPixelDeposited(0x4fff8a, 0);
        }
      },
      target
    )
  );
  await sleep(1800);
  const lvl = await page.evaluate(G((g) => g.recon.level));
  check(lvl >= Math.floor(target * 4), `milestone ${Math.floor(target * 100)}% reached (level ${lvl})`);
  await page.evaluate(
    G((g) => {
      g.player.carried.length = 0;
    })
  );
  await shot(page, `06-milestone-${Math.floor(target * 4)}`);
}
const kinds = await page.evaluate(G((g) => g.director.enemies.map((e) => e.kind)));
check(kinds.includes('chaser') && kinds.includes('glitch') && kinds.includes('destroyer'), `all enemy types spawned (${kinds.join(',')})`);
const decor = await page.evaluate(G((g) => g.decorations.items.filter((d) => d.shown).length));
check(decor > 50, `decorations appeared (${decor})`);

// Zoom out to show the world
await page.evaluate(
  G((g) => {
    g.cameras.main.stopFollow();
    g.cameras.main.setZoom(0.45);
    g.cameras.main.centerOn(g.core.x, g.core.y);
  })
);
await sleep(600);
await shot(page, '07-world-75');
await page.evaluate(
  G((g) => {
    g.applyZoom();
    g.cameras.main.startFollow(g.player.sprite, true, 0.12, 0.12);
  })
);

// Glitch corruption & repair
const corr = await page.evaluate(
  G((g) => {
    const n = g.recon.corruptAround(g.core.x + 200, g.core.y, 80, 10);
    return { n, pct: g.recon.percent };
  })
);
check(corr.n > 0, `glitch corruption hits restored tiles (${corr.n})`);
await page.evaluate(
  G((g) => {
    g.player.sprite.setPosition(g.core.x + 200, g.core.y);
    g.player.body.reset(g.core.x + 200, g.core.y);
  })
);
await sleep(400);
const after = await page.evaluate(G((g) => ({ repaired: g.run.repaired })));
check(after.repaired > 0, `walking over corruption repairs it (${after.repaired})`);

// Chaser steal + dash stun
const steal = await page.evaluate(
  G((g) => {
    g.player.invuln = 0;
    g.player.lives = 3;
    for (let i = 0; i < 6; i++) g.player.addPixel(0xffe14f);
    const c = g.director.enemies.find((e) => e.kind === 'chaser');
    c.stunTime = 0;
    c.spawnTime = 0;
    c.sprite.setPosition(g.player.x, g.player.y);
    c.body.reset(g.player.x, g.player.y);
    g.updateEnemies(0.016);
    return { lives: g.player.lives, carried: g.player.carried.length, stolen: c.stolen.length };
  })
);
check(steal.lives === 2 && steal.stolen === 5, `chaser hit costs a life and steals 5 (lives ${steal.lives}, stolen ${steal.stolen})`);
const stun = await page.evaluate(
  G((g) => {
    const c = g.director.enemies.find((e) => e.kind === 'chaser');
    g.player.invuln = 0;
    g.player.dashTime = 0.1;
    c.sprite.setPosition(g.player.x, g.player.y);
    c.body.reset(g.player.x, g.player.y);
    const before = g.collectibles.count;
    g.updateEnemies(0.016);
    return { stunned: c.stunned, dropped: g.collectibles.count - before };
  })
);
check(stun.stunned && stun.dropped === 5, `dash stuns chaser and recovers pixels (${stun.dropped})`);

// Home is a safe zone: enemies cannot hurt you there and are pushed out
await page.evaluate(
  G((g) => {
    // body.reset doesn't clear the knockback from the chaser hit above
    g.player.knock = 0;
    g.player.vel.set(0, 0);
    g.player.body.reset(g.core.x + 20, g.core.y + 30);
  })
);
// Wait until a game frame has seen the player at home (a slow machine may not
// have run one yet)
await page.waitForFunction(() => window.__lastPixel.game.scene.getScene('Game').player.safe, { timeout: 3000 }).catch(() => {});
// The HUD refreshes a few times a second
await page.waitForFunction(() => !document.querySelector('#hud-safe').classList.contains('hidden'), { timeout: 3000 }).catch(() => {});
const safe = await page.evaluate(
  G((g) => {
    const c = g.director.enemies.find((e) => e.kind === 'chaser');
    g.player.invuln = 0;
    g.player.dashTime = 0;
    const lives = g.player.lives;
    c.stunTime = 0;
    c.spawnTime = 0;
    c.retreat = 0;
    c.body.reset(g.player.x, g.player.y);
    g.updateEnemies(0.016);
    return { safe: g.player.safe, lost: lives - g.player.lives, dist: Math.hypot(c.x - g.core.x, c.y - g.core.y), hud: !document.querySelector('#hud-safe').classList.contains('hidden') };
  })
);
check(safe.safe && safe.lost === 0, `enemies cannot hurt you at home (lives lost: ${safe.lost})`);
check(safe.dist > 84, `enemy pushed out of the home zone (${safe.dist.toFixed(0)}px from core)`);
check(safe.hud, 'HUD shows SAFE ZONE');

// While you stay home, chasers wander off instead of waiting at the edge
await page.evaluate(G((g) => { g.player.invuln = 99; }));
await sleep(5000);
const waiting = await page.evaluate(
  G((g) => {
    const near = g.director.enemies.filter((e) => e.alive && e.kind === 'chaser' && Math.hypot(e.x - g.core.x, e.y - g.core.y) < 200);
    g.player.invuln = 0;
    return { safe: g.player.safe, n: near.length, at: near.map((e) => Math.round(Math.hypot(e.x - g.core.x, e.y - g.core.y))) };
  })
);
check(waiting.safe && waiting.n === 0, `chasers leave while you are safe at home (${waiting.n} still near: ${waiting.at.join(', ')}px)`);

// Home power-ups: one spawns inside the core zone; walking into it grants a power
await page.evaluate(G((g) => { g.powers.timer = 0; }));
// Spawns on the next frame; allow for a slow machine
await page.waitForFunction(() => window.__lastPixel.game.scene.getScene('Game').powers.current, { timeout: 3000 }).catch(() => {});
const orb = await page.evaluate(G((g) => g.powers.current && { x: g.powers.current.x, y: g.powers.current.y, type: g.powers.current.type, inHome: g.core.contains(g.powers.current.x, g.powers.current.y) }));
check(orb && orb.inHome, `power-up spawns inside the home zone (${orb && orb.type})`);
await page.evaluate(G((g, o) => g.player.body.reset(o.x, o.y), orb));
await sleep(250);
const got = await page.evaluate(G((g) => ({ power: g.player.power, t: g.player.powerT, label: document.querySelector('#hud-power-label').textContent, shown: !document.querySelector('#hud-power').classList.contains('hidden'), left: !!g.powers.current })));
check(got.power === orb.type && got.t > 5 && !got.left, `walking into it grants ${got.power} (${got.t.toFixed(1)}s)`);
check(got.shown && got.label.length > 0, `HUD shows the active power (${got.label})`);
await shot(page, '07b-power');
const shield = await page.evaluate(
  G((g) => {
    g.player.givePower('shield');
    g.player.invuln = 0;
    const lives = g.player.lives;
    g.damagePlayer(g.player.x + 5, g.player.y, null);
    return { lost: lives - g.player.lives, power: g.player.power };
  })
);
check(shield.lost === 0 && shield.power === null, 'shield blocks one hit and is used up');
const magnet = await page.evaluate(
  G((g) => {
    g.player.givePower('magnet');
    g.player.carried.length = 0;
    const it = g.collectibles.items[0];
    g.player.body.reset(it.x + 120, it.y);
    return true;
  })
);
await sleep(700);
const mag = await page.evaluate(G((g) => g.player.carried.length));
check(magnet && mag >= 1, `magnet pulls pixels from afar (${mag} collected)`);
await page.evaluate(G((g) => { g.player.power = null; g.player.powerT = 0; g.player.invuln = 999; }));

// Pause via key and blur
await page.keyboard.press('Escape');
await sleep(300);
check((await page.evaluate(() => window.__lastPixel.state)) === 'paused', 'ESC pauses');
await shot(page, '08-pause');
await page.click('#screen-pause [data-action="resume"]');
await sleep(300);
check((await page.evaluate(() => window.__lastPixel.state)) === 'playing', 'resume works');
await page.evaluate(() => window.dispatchEvent(new Event('blur')));
await sleep(200);
check((await page.evaluate(() => window.__lastPixel.state)) === 'paused', 'losing focus pauses');
await page.click('#screen-pause [data-action="resume"]');
await sleep(500);
await shot(page, '09-hud');

// Victory
await page.evaluate(
  G((g) => {
    g.player.invuln = 99;
    while (g.recon.percent < 1 && g.stateName === 'playing') {
      g.player.addPixel(0x4fb8ff);
      g.onPixelDeposited(0x4fb8ff, 0);
      if (g.recon.pointer >= g.map.count && g.recon.corrupted.size === 0 && g.recon.percent < 1) break;
    }
  })
);
await sleep(2500);
await shot(page, '10-victory-anim');
await page.waitForFunction(() => window.__lastPixel.state === 'ended', { timeout: 12000 });
await sleep(500);
check(await page.$eval('#screen-victory', (e) => !e.classList.contains('hidden')), 'victory screen at 100%');
await shot(page, '11-victory-screen');
const rec = await page.evaluate(() => window.__lastPixel.store.data);
check(rec.stats.fastestWin > 0 && rec.unlocked.includes('prism'), 'win recorded and Prism skin unlocked');

// Game over and restart
await page.click('#screen-victory [data-action="restart"]');
await page.waitForFunction(() => window.__lastPixel.state === 'playing', { timeout: 10000 });
await sleep(500);
const fresh = await page.evaluate(G((g) => ({ pct: g.recon.percent, lives: g.player.lives, score: g.run.score })));
check(fresh.pct < 0.03 && fresh.lives === 3 && fresh.score === 0, 'restart gives a fresh run');
await page.evaluate(
  G((g) => {
    g.player.invuln = 0;
    g.player.lives = 1;
    g.damagePlayer(g.player.x + 10, g.player.y, null);
  })
);
await sleep(1000);
await shot(page, '12-dying');
await page.waitForFunction(() => window.__lastPixel.state === 'ended', { timeout: 6000 });
await sleep(400);
check(await page.$eval('#screen-gameover', (e) => !e.classList.contains('hidden')), 'game over screen at 0 lives');
await shot(page, '13-gameover');
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__lastPixel.state === 'playing', { timeout: 6000 });
check(true, 'immediate restart from game over');

// Game setup options: 3 min limit, few pixels, no enemies
await page.click('#btn-pause');
await sleep(200);
await page.click('#screen-pause [data-action="menu"]');
await sleep(500);
await page.click('#screen-menu [data-action="modes"]');
await page.waitForSelector('#screen-modes.active, #screen-modes:not(.hidden)', { timeout: 3000 }).catch(() => {});
await page.click('#screen-modes [data-action="setup"]');
await sleep(300);
check(await page.$eval('#screen-setup', (e) => !e.classList.contains('hidden')), 'PLAY opens game setup');
const pickOpt = (row, label) =>
  page.evaluate(
    (row, label) => {
      const seg = document.querySelectorAll('#setup-options .seg')[row];
      [...seg.querySelectorAll('button')].find((b) => b.textContent === label).click();
    },
    row,
    label
  );
await pickOpt(0, '3 MIN');
await pickOpt(1, 'FEW');
await pickOpt(2, 'NONE');
await sleep(200);
await shot(page, '15-setup');
await page.click('#screen-setup [data-action="start"]');
await page.waitForFunction(() => window.__lastPixel.state === 'playing', { timeout: 10000 });
await sleep(4500);
const custom = await page.evaluate(G((g) => ({ pixels: g.collectibles.count, enemies: g.director.enemies.length + g.director.pending.length, left: g.timeLeft })));
check(custom.pixels <= 60 && custom.pixels >= 55, `pixel count option applied (${custom.pixels})`);
check(custom.enemies === 0, `no-enemies option applied (${custom.enemies})`);
check(custom.left > 170 && custom.left < 180, `time limit counts down (${custom.left.toFixed(1)}s left)`);
check((await page.$eval('#hud-time-label', (e) => e.textContent)) === 'TIME LEFT', 'HUD shows TIME LEFT');
await page.evaluate(G((g) => (g.run.time = g.setup.time - 0.5)));
await page.waitForFunction(() => window.__lastPixel.state === 'ended', { timeout: 8000 });
await sleep(400);
check(await page.$eval('#screen-gameover', (e) => !e.classList.contains('hidden')), 'time up ends the run');
await shot(page, '16-timeup');
// restore defaults for the rest of the test
await page.evaluate(() => window.__lastPixel.store.setSetting('setup', { time: 0, pixels: 100, enemies: 'normal' }));
await page.click('#screen-gameover [data-action="restart"]');
await page.waitForFunction(() => window.__lastPixel.state === 'playing', { timeout: 10000 });

// Real-time play: let the AI run for a while with simple movement
await page.evaluate(
  G((g) => {
    g.player.invuln = 0;
  })
);
const t0 = Date.now();
const keys = ['w', 'd', 's', 'a'];
let k = 0;
while (Date.now() - t0 < 8000) {
  await page.keyboard.down(keys[k % 4]);
  await sleep(700);
  await page.keyboard.up(keys[k % 4]);
  k++;
}
const live = await page.evaluate(G((g) => ({ t: g.run.time, collected: g.run.collected, enemies: g.director.enemies.length, fps: g.game.loop.actualFps })));
check(live.t > 6, `survival timer runs (${live.t.toFixed(1)}s, ${live.collected} collected, ${live.enemies} enemies, ${live.fps.toFixed(0)} fps)`);
await shot(page, '14-live-play');

await page.click('#btn-pause');
await sleep(200);
await page.click('#screen-pause [data-action="menu"]');
await sleep(600);
check((await page.evaluate(() => window.__lastPixel.state)) === 'menu', 'return to main menu');
await page.close();

// ----------------------------------------------------------------- mobile
console.log('Mobile 390x844 (portrait, touch)');
page = await openPage(390, 844, true);
await shot(page, '20-mobile-menu');
await page.tap('#screen-menu [data-action="modes"]');
await page.tap('#screen-modes [data-action="setup"]');
await sleep(300);
await shot(page, '20b-mobile-setup');
await page.tap('#screen-setup [data-action="start"]');
await page.waitForFunction(() => window.__lastPixel.state === 'playing', { timeout: 10000 });
await sleep(600);
check(await page.$eval('#touch', (e) => !e.classList.contains('hidden')), 'touch controls shown');
const m0 = await page.evaluate(G((g) => ({ x: g.player.x, y: g.player.y })));
await page.touchscreen.touchStart(80, 600);
await page.touchscreen.touchMove(80, 520);
await sleep(700);
await page.touchscreen.touchEnd();
const m1 = await page.evaluate(G((g) => ({ x: g.player.x, y: g.player.y })));
check(m0.y - m1.y > 50, `virtual joystick moves player (${Math.round(m0.y - m1.y)}px)`);
await page.tap('#touch-dash');
await sleep(100);
check((await page.evaluate(G((g) => g.player.dashCooldown))) > 0, 'touch dash button works');
await shot(page, '21-mobile-game');
await page.close();

console.log('Landscape phone 844x390');
page = await openPage(844, 390, true);
await shot(page, '22-landscape-menu');
await page.tap('#screen-menu [data-action="modes"]');
await page.tap('#screen-modes [data-action="setup"]');
await sleep(300);
await page.tap('#screen-setup [data-action="start"]');
await page.waitForFunction(() => window.__lastPixel.state === 'playing', { timeout: 10000 });
await sleep(700);
await shot(page, '23-landscape-game');
await page.close();

console.log('Resize 1920x1080 -> 800x600');
page = await openPage(1920, 1080);
await startGame(page);
await shot(page, '30-1080p');
await page.setViewport({ width: 800, height: 600 });
await sleep(600);
const size = await page.evaluate(() => {
  const c = document.querySelector('#game canvas');
  return { w: c.width, h: c.height };
});
check(size.w === 800 && size.h === 600, `canvas follows window resize (${size.w}x${size.h})`);
await shot(page, '31-resized');
await page.close();

await browser.close();
server.close();

const realErrors = errors.filter((e) => !/AudioContext|favicon/i.test(e));
check(realErrors.length === 0, `no console errors${realErrors.length ? ':\n    ' + realErrors.slice(0, 10).join('\n    ') : ''}`);
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
