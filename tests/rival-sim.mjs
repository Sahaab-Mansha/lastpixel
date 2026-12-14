// Headless Rival balance test: bots play full territory matches against the
// real server simulation, much faster than real time.
//
// Usage: node tests/rival-sim.mjs   (MATCHES=4 per player count, TIME=300)

import { RivalSim } from '../src/net/sim/RivalSim.js';
import { SNAPSHOT_EVERY, RIVAL } from '../src/net/sim/shared.js';
import { WORLD_W, WORLD_H } from '../src/config.js';

const MATCHES = Number(process.env.MATCHES || 4);
const TIME = Number(process.env.TIME || 300);
const hyp = Math.hypot;
let failures = 0;
const check = (cond, label) => {
  if (!cond) {
    failures++;
    console.log(`  FAIL ${label}`);
  }
};

// Bot: grab the Prism when it is close, deposit when loaded, dash-check a
// loaded rival nearby (aggressive bots only), otherwise collect; avoid enemies.
function botInput(sim, p, aggressive) {
  const enemies = sim.enemies.filter((e) => e.alive && e.spawnT <= 0);
  const core = sim.stations[p.core];
  let target = null;
  let dash = false;
  const z = sim.prism;
  if (p.prism) target = core;
  else if (z && !z.carrier && hyp(z.x - p.x, z.y - p.y) < 500) target = z;
  else if (z && z.carrier && z.carrier !== p.id && aggressive) target = sim.players.get(z.carrier);
  else if (p.colors.length >= 24 || (p.colors.length >= 10 && hyp(core.x - p.x, core.y - p.y) < 260)) target = core;
  else {
    let best = null;
    let bs = Infinity;
    for (const it of sim.pixels.values()) {
      let s = hyp(it.x - p.x, it.y - p.y);
      for (const e of enemies) if (hyp(it.x - e.x, it.y - e.y) < 90) s += 250;
      if (s < bs) {
        bs = s;
        best = it;
      }
    }
    target = best || core;
  }
  if (aggressive && p.dashCd <= 0) {
    for (const q of sim.players.values()) {
      if (q === p || q.down || q.colors.length + (q.prism ? 10 : 0) < 5) continue;
      const d = hyp(q.x - p.x, q.y - p.y);
      if (d < 70) {
        target = q;
        dash = true;
      }
    }
  }
  let tx = target.x - p.x;
  let ty = target.y - p.y;
  let d = hyp(tx, ty) || 1;
  tx /= d;
  ty /= d;
  for (const e of enemies) {
    if (e.stun > 0) continue;
    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const de = hyp(dx, dy) || 1;
    if (de < 120) {
      tx += (dx / de) * (1 - de / 120) * 2.2;
      ty += (dy / de) * (1 - de / 120) * 2.2;
    }
    if (de < 60 && p.dashCd <= 0) {
      tx = -dx;
      ty = -dy;
      dash = true;
    }
  }
  d = hyp(tx, ty) || 1;
  return { mx: tx / d, my: ty / d, dash };
}

// Scripted tail crashes: B walks a straight line in the middle of the map
// (its tail behind it), A is dropped onto a tail pixel.
function tailCase(setup) {
  const players = [{ id: 1, slot: 0, name: 'A' }, { id: 2, slot: 1, name: 'B' }];
  const sim = new RivalSim({ seed: 1234, players, settings: { time: 180, enemies: 'none' } });
  const a = sim.players.get(1);
  const b = sim.players.get(2);
  const start = setup.at || { x: WORLD_W / 2 - 200, y: WORLD_H / 2 };
  b.x = start.x;
  b.y = start.y;
  b.tail.reset(b.x, b.y);
  for (let k = 0; k < 120; k++) {
    b.x += 4;
    b.tail.push(b.x, b.y);
  }
  b.colors = Array.from({ length: setup.b ?? 10 }, (_, i) => i % 9);
  a.colors = Array.from({ length: setup.a ?? 7 }, (_, i) => i % 9);
  a.invuln = 0;
  const seg = sim.tailPoint(b, setup.seg ?? 5);
  a.x = seg.x;
  a.y = seg.y + 2;
  setup.before?.(sim, a, b);
  const pixelsBefore = sim.pixels.size;
  sim.updateTailHits();
  return { sim, a, b, downs: sim.events.filter((e) => e[0] === 'down'), scattered: sim.pixels.size - pixelsBefore };
}

{
  let r = tailCase({});
  check(r.a.down && r.a.colors.length === 0 && r.b.colors.length === 17, `tail crash knocks you out and gives the tail owner all 7 pixels (a=${r.a.colors.length} b=${r.b.colors.length})`);
  check(r.downs.length === 1 && r.downs[0][2] === 2 && r.downs[0][4] === 'tail', 'tail crash event names the killer');
  check(r.b.stats.kills === 1 && r.b.stats.knocked === 7, 'tail crash stats');

  r = tailCase({ before: (sim, a) => (a.dashT = 0.1) });
  check(!r.downs.length && r.a.colors.length === 7, 'dashing through a tail is not a crash');

  r = tailCase({ seg: 0 });
  check(!r.downs.length, `the first ${RIVAL.tailSkip} tail pixels don't count`);

  r = tailCase({ a: 0 });
  check(r.a.down, 'an empty player who hits a tail is knocked out too');

  r = tailCase({ b: 38, a: 5 });
  check(r.b.colors.length === RIVAL.capacity && r.a.colors.length === 0 && r.scattered === 3, `overflow past ${RIVAL.capacity} scatters (b=${r.b.colors.length}, scattered ${r.scattered})`);

  r = tailCase({ before: (sim, a) => ((a.power = 3), (a.powerT = 5)) });
  check(!r.downs.length && !r.a.down && r.a.colors.length === 7 && r.a.power === 0, 'a shield blocks a tail crash');

  // B's head ends 50 px right of core 0, so tail pixel 5 (66 px back) is inside it
  const st = r.sim.stations[0];
  r = tailCase({ at: { x: st.x + 50 - 480, y: st.y + 10 } });
  check(Math.hypot(r.a.x - st.x, r.a.y - st.y) < 84 && !r.downs.length, 'no tail crashes inside a core');

  r = tailCase({ before: (sim, a) => ((a.prism = 1), (sim.prism = { x: a.x, y: a.y, carrier: a.id, lock: 0 })) });
  check(r.a.prism === 0 && r.sim.prism && !r.sim.prism.carrier, 'the Prism drops on a tail crash');

  // Dash kill: B dashes into A away from both cores
  r = tailCase({ seg: 30, before: (sim, a, b) => {
    b.colors = [1, 2];
    Object.assign(b, { x: a.x - 20, y: a.y, dashT: 0.1 });
  } });
  r.sim.events.length = 0;
  r.sim.updateChecks();
  check(r.a.down && r.a.colors.length === 0 && r.b.colors.length === 9, `a dash knocks a rival out and takes their pixels (a down=${r.a.down}, b=${r.b.colors.length})`);
  check(r.sim.events.some((e) => e[0] === 'down' && e[1] === 1 && e[2] === 2 && e[4] === 'dash'), 'dash kill event');
  // Respawn: back at your own core after the timer
  for (let k = 0; k < Math.ceil(RIVAL.respawn * 30) + 2; k++) r.sim.updateRepairAndRevive();
  const home = r.sim.stations[r.a.core];
  check(!r.a.down && Math.hypot(r.a.x - home.x, r.a.y - home.y) < 60 && r.a.invuln > 0, 'knocked-out player respawns at their core with a short shield');

  // Monster: one hit knocks you out and the pixels drop where you fell
  r = tailCase({ seg: 30 });
  const before = r.sim.pixels.size;
  r.sim.hurt(r.a, r.a.x + 10, r.a.y, { kind: 'chaser', stolen: [], retreat: 0 });
  check(r.a.down && r.a.colors.length === 0 && r.sim.pixels.size - before === 7, `a monster hit knocks you out and drops all 7 pixels (${r.sim.pixels.size - before} dropped)`);
}

let bytes = 0;
let snaps = 0;
const rows = [];
const events = {};
for (const n of [2, 3, 4]) {
  for (let m = 0; m < MATCHES; m++) {
    const players = Array.from({ length: n }, (_, i) => ({ id: i + 1, slot: i, name: `BOT${i + 1}` }));
    const sim = new RivalSim({ seed: (Math.random() * 1e9) | 0, players, settings: { time: TIME, enemies: 'few' } });
    let seq = 0;
    while (!sim.over) {
      seq++;
      for (const p of sim.players.values()) sim.addInput(p.id, { seq, ...botInput(sim, p, p.id % 2 === 0) });
      sim.step();
      if (sim.tick % SNAPSHOT_EVERY === 0) {
        const snap = sim.snapshot();
        for (const ev of snap.ev) events[ev[0]] = (events[ev[0]] || 0) + 1;
        bytes += JSON.stringify(snap).length;
        snaps++;
      }
      if (sim.time > TIME + 60) break;
    }

    // Invariants: territory counts match the owner grid, owned tiles are restored
    const counts = [0, 0, 0, 0];
    let bad = 0;
    for (let i = 0; i < sim.map.count; i++) {
      if (sim.owner[i]) counts[sim.owner[i] - 1]++;
      if (sim.owner[i] && sim.tile[i] !== 1) bad++;
      if (!sim.owner[i] && sim.tile[i] === 1) bad++;
    }
    check(counts.every((c, s) => c === sim.territory[s]), `territory counts match the grid (${counts} vs ${sim.territory})`);
    check(bad === 0, `owned tiles are exactly the restored tiles (${bad} mismatches)`);
    check(sim.over, 'match ended');

    const sum = sim.summary();
    rows.push({
      players: n,
      end: `${sum.reason} @ ${Math.floor(sum.time / 60)}:${String(Math.round(sum.time % 60)).padStart(2, '0')}`,
      winner: sum.winner ? `BOT${sum.winner}` : 'draw',
      territory: sum.players.map((p) => `${p.name}:${Math.round((p.territory / sum.total) * 100)}%`).join(' '),
      world: `${Math.round(sim.percent * 100)}%`,
      taken: sum.players.reduce((a, p) => a + p.taken, 0),
      kos: sum.players.reduce((a, p) => a + p.kills, 0),
      prisms: sum.players.reduce((a, p) => a + p.prisms, 0),
      downs: sum.players.reduce((a, p) => a + p.downs, 0),
    });
  }
}
console.table(rows);
console.log('events:', events);
console.log(`average snapshot: ${Math.round(bytes / snaps)} bytes (${Math.round(((bytes / snaps) * 15) / 1024)} KB/s per client at 15 Hz)`);

check(events.prism > 0, 'the Prism spawns');
check(events.down > 0, 'knock-outs happen');
check(events.final > 0, 'the final stretch starts');
if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('rival-sim: all checks passed');
