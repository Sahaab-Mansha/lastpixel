// Open World simulation checks (headless, no server): monster count and the
// rule that only your own core keeps you safe from monsters.
//
// Usage: node tests/openworld-sim.mjs

import { OpenWorldSim } from '../src/net/sim/OpenWorldSim.js';
import { TeamUpSim } from '../src/net/sim/TeamUpSim.js';
import { RivalSim } from '../src/net/sim/RivalSim.js';
import { OPENWORLD } from '../src/net/sim/shared.js';

let failures = 0;
const ok = (cond, label) => {
  console.log(`  ${cond ? 'ok ' : 'FAIL'} ${label}`);
  if (!cond) failures++;
};

const run = (sim, seconds) => {
  for (let t = 0; t < seconds * 30; t++) {
    for (const p of sim.players.values()) {
      const st = sim.stations[p.core];
      Object.assign(p, { x: st.x, y: st.y, invuln: 99 }); // parked at home, untouchable
    }
    sim.step();
  }
};
const monsters = (sim) => sim.enemies.filter((e) => e.alive).length;

console.log('Monster count');
{
  const sim = new OpenWorldSim({ seed: 7, settings: {} });
  for (let i = 1; i <= 2; i++) sim.addPlayer({ id: i, name: `P${i}`, key: `key${i}` });
  run(sim, 20);
  ok(monsters(sim) === OPENWORLD.enemies, `2 players: ${OPENWORLD.enemies} monsters on the map (${monsters(sim)})`);
  for (let i = 3; i <= 6; i++) sim.addPlayer({ id: i, name: `P${i}`, key: `key${i}` });
  run(sim, 20);
  ok(monsters(sim) === OPENWORLD.enemiesMany, `6 players: ${OPENWORLD.enemiesMany} monsters (${monsters(sim)})`);
  run(sim, 60);
  ok(monsters(sim) <= OPENWORLD.enemiesMany, `never more than ${OPENWORLD.enemiesMany} (${monsters(sim)})`);
}

console.log('Homes');
// A chaser placed right on top of player p; returns whether p got knocked out
function chaserHits(where) {
  const sim = new OpenWorldSim({ seed: 11, settings: {} });
  const a = sim.players.get(sim.addPlayer({ id: 1, name: 'A', key: 'ka' }).id);
  sim.addPlayer({ id: 2, name: 'B', key: 'kb' });
  const b = sim.players.get(2);
  const spot = where === 'own' ? sim.stations[a.core] : where === 'rival' ? sim.stations[b.core] : sim.stations[9];
  Object.assign(a, { x: spot.x + 10, y: spot.y, invuln: 0 });
  const e = sim.makeEnemy('chaser', a.x, a.y);
  e.spawnT = 0;
  sim.updateEnemies();
  return a.down;
}
ok(!chaserHits('own'), 'safe from monsters inside your own core');
ok(chaserHits('rival'), "a monster can knock you out inside another player's core");
ok(chaserHits('empty'), 'and inside an empty core');
{
  const sim = new OpenWorldSim({ seed: 11, settings: {} });
  sim.addPlayer({ id: 1, name: 'A', key: 'ka' });
  const st = sim.stations[5];
  const e = sim.makeEnemy('chaser', st.x + 5, st.y);
  e.spawnT = 0;
  sim.updateEnemies();
  ok(Math.hypot(e.x - st.x, e.y - st.y) < 84, 'monsters can walk into cores');
}

{
  // The only player sits in their own core: chasers must not camp at its edge
  const sim = new OpenWorldSim({ seed: 3, settings: {} });
  const p = sim.players.get(sim.addPlayer({ id: 1, name: 'A', key: 'ka' }).id);
  const home = sim.stations[p.core];
  const list = [];
  for (let k = 0; k < 3; k++) {
    const e = sim.makeEnemy('chaser', home.x + 110 + k * 12, home.y + 20);
    e.spawnT = 0;
    list.push(e);
  }
  sim.spawnCooldown = 999; // only these three
  for (let t = 0; t < 30 * 12; t++) {
    Object.assign(p, { x: home.x, y: home.y, vx: 0, vy: 0, invuln: 0 });
    sim.updateEnemies();
  }
  const near = list.filter((e) => e.alive && Math.hypot(e.x - home.x, e.y - home.y) < 220).length;
  ok(!p.down && near === 0, `chasers wander off instead of waiting at your home's edge (${near} still nearby)`);
}

// Same rule in Team Up and Rival (shared TeamUpSim.roamAway)
for (const [mode, Sim] of [['Team Up', TeamUpSim], ['Rival', RivalSim]]) {
  const sim = new Sim({ seed: 5, players: [{ id: 1, name: 'A', slot: 0 }, { id: 2, name: 'B', slot: 1 }], settings: { enemies: 'none' } });
  const p = sim.players.get(1);
  const home = sim.stations[p.core ?? 0];
  const list = [];
  for (let k = 0; k < 3; k++) {
    const e = sim.makeEnemy('chaser', home.x + 110 + k * 12, home.y + 20);
    e.spawnT = 0;
    list.push(e);
  }
  for (let t = 0; t < 30 * 12; t++) {
    for (const q of sim.players.values()) {
      const h = sim.stations[q.core ?? 0];
      Object.assign(q, { x: h.x, y: h.y, vx: 0, vy: 0, invuln: 0 });
    }
    sim.updateEnemies();
  }
  const near = list.filter((e) => e.alive && Math.hypot(e.x - home.x, e.y - home.y) < 220).length;
  ok(!p.down && near === 0, `${mode}: chasers leave a home whose player is safe inside (${near} still nearby)`);
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
