// Open World load probe: a full room (10 players running around, dashing and
// picking up pixels) for 5 simulated minutes. Reports the server's cost per
// tick and the snapshot size each client receives.
//
// Usage: node tests/openworld-load.mjs

import { OpenWorldSim } from '../src/net/sim/OpenWorldSim.js';
import { OPENWORLD, TICK_RATE, SNAPSHOT_EVERY } from '../src/net/sim/shared.js';

const sim = new OpenWorldSim({ seed: 3, settings: {} });
const ids = [];
for (let i = 1; i <= OPENWORLD.maxPlayers; i++) ids.push(sim.addPlayer({ id: i, name: `P${i}`, key: `key${i}` }).id);

const dirs = new Map(ids.map((id) => [id, { mx: 0, my: 0 }]));
const times = [];
let bytes = 0, snaps = 0, seq = 0, maxBytes = 0;
const ticks = 5 * 60 * TICK_RATE;
for (let t = 0; t < ticks; t++) {
  for (const id of ids) {
    const d = dirs.get(id);
    if (t % 45 === id % 45) Object.assign(d, { mx: Math.random() * 2 - 1, my: Math.random() * 2 - 1 });
    sim.addInput(id, { seq: ++seq, ...d, dash: Math.random() < 0.01 });
  }
  const t0 = performance.now();
  sim.step();
  if (sim.tick % SNAPSHOT_EVERY === 0) {
    const n = JSON.stringify(sim.snapshot()).length;
    bytes += n;
    snaps++;
    maxBytes = Math.max(maxBytes, n);
  }
  times.push(performance.now() - t0);
}
times.sort((a, b) => a - b);
const pct = (q) => times[Math.floor(times.length * q)].toFixed(3);
const avg = times.reduce((a, b) => a + b, 0) / times.length;
const avgSnap = bytes / snaps;
console.log(`tick cost: avg ${avg.toFixed(3)} ms, p50 ${pct(0.5)}, p99 ${pct(0.99)}, max ${times.at(-1).toFixed(3)} (budget ${(1000 / TICK_RATE).toFixed(1)} ms)`);
console.log(`snapshot: avg ${Math.round(avgSnap)} B, max ${maxBytes} B -> ${((avgSnap * (TICK_RATE / SNAPSHOT_EVERY)) / 1024).toFixed(1)} KB/s per client, ${((avgSnap * (TICK_RATE / SNAPSHOT_EVERY) * OPENWORLD.maxPlayers) / 1024).toFixed(0)} KB/s per room`);
console.log(`ground claimed: ${(sim.percent * 100).toFixed(1)}%, monsters ${sim.enemies.filter((e) => e.alive).length}`);
const fail = avg > 2 || Number(pct(0.99)) > 10;
console.log(fail ? 'FAIL: tick too slow' : 'ok');
process.exit(fail ? 1 : 0);
