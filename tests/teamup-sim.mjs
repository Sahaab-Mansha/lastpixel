// Headless Team Up balance test: bots play full matches against the real
// server simulation, much faster than real time.
//
// Usage: node tests/teamup-sim.mjs   (MATCHES=4 per player count)

import { TeamUpSim, MATCH_TIME } from '../src/net/sim/TeamUpSim.js';
import { DT, SNAPSHOT_EVERY } from '../src/net/sim/shared.js';

const MATCHES = Number(process.env.MATCHES || 4);
const hyp = Math.hypot;

// Bot: revive teammates, attack an exposed boss, deposit when loaded,
// repair nearby corruption, otherwise collect; avoid enemies and zones.
function botInput(sim, p) {
  const enemies = sim.enemies.filter((e) => e.alive && e.spawnT <= 0);
  let target = null;
  let dash = false;
  const downed = [...sim.players.values()].find((d) => d.down);
  const boss = sim.boss && sim.boss.alive ? sim.boss : null;
  const nearestStation = sim.stations.reduce((a, s) => (hyp(s.x - p.x, s.y - p.y) < hyp(a.x - p.x, a.y - p.y) ? s : a));
  if (downed && hyp(downed.x - p.x, downed.y - p.y) < 900) target = downed;
  else if (boss && boss.state === 'exposed') {
    target = boss;
    if (hyp(boss.x - p.x, boss.y - p.y) < 130 && p.dashCd <= 0) dash = true;
  } else if (p.colors.length >= 20 || (p.colors.length >= 8 && hyp(nearestStation.x - p.x, nearestStation.y - p.y) < 260)) target = nearestStation;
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
    target = best || nearestStation;
  }
  let tx = target.x - p.x;
  let ty = target.y - p.y;
  let d = hyp(tx, ty) || 1;
  tx /= d;
  ty /= d;
  for (const e of enemies) {
    if (e.stun > 0 || (e === boss && boss.state === 'exposed')) continue;
    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const de = hyp(dx, dy) || 1;
    const range = e.kind === 'boss' ? 190 : 120;
    if (de < range) {
      tx += (dx / de) * (1 - de / range) * 2.2;
      ty += (dy / de) * (1 - de / range) * 2.2;
    }
    if (e.kind !== 'boss' && de < 60 && p.dashCd <= 0) {
      tx = -dx;
      ty = -dy;
      dash = true;
    }
  }
  for (const h of sim.hazards) {
    const dx = p.x - h.x;
    const dy = p.y - h.y;
    const dh = hyp(dx, dy) || 1;
    if (dh < h.r + 30) {
      tx += (dx / dh) * 3;
      ty += (dy / dh) * 3;
    }
  }
  d = hyp(tx, ty) || 1;
  return { mx: tx / d, my: ty / d, dash };
}

let bytes = 0;
let snaps = 0;
const rows = [];
for (const n of [2, 3, 4]) {
  for (let m = 0; m < MATCHES; m++) {
    const players = Array.from({ length: n }, (_, i) => ({ id: i + 1, slot: i, name: `BOT${i + 1}` }));
    const sim = new TeamUpSim({ seed: (Math.random() * 1e9) | 0, players });
    let seq = 0;
    const marks = {};
    while (sim.phase === 'play' || sim.phase === 'boss') {
      seq++;
      for (const p of sim.players.values()) sim.addInput(p.id, { seq, ...botInput(sim, p) });
      sim.step();
      for (const [k, v] of [['25%', 0.25], ['50%', 0.5], ['75%', 0.75]]) if (!marks[k] && sim.percent >= v) marks[k] = Math.round(sim.time);
      if (sim.tick % SNAPSHOT_EVERY === 0) {
        const json = JSON.stringify(sim.snapshot());
        bytes += json.length;
        snaps++;
      }
      if (sim.time > MATCH_TIME + 5) break;
    }
    const sum = sim.summary();
    rows.push({
      players: n,
      result: sum.won ? 'WON' : `LOST (${sum.reason})`,
      time: `${Math.floor(sum.time / 60)}:${String(Math.round(sum.time % 60)).padStart(2, '0')}`,
      restored: `${Math.round(sum.percent * 100)}%`,
      '25/50/75 at': `${marks['25%'] ?? '-'}/${marks['50%'] ?? '-'}/${marks['75%'] ?? '-'}s`,
      downs: sum.players.reduce((a, p) => a + p.downs, 0),
      revives: sum.players.reduce((a, p) => a + p.revives, 0),
      bossHits: sum.players.reduce((a, p) => a + p.bossHits, 0),
    });
  }
}
console.table(rows);
console.log(`average snapshot: ${Math.round(bytes / snaps)} bytes (${Math.round(((bytes / snaps) * 15) / 1024)} KB/s per client at 15 Hz)`);
console.log(`(${DT.toFixed(4)}s fixed step)`);
