// Code shared by the authoritative server simulation and the client's
// prediction of its own player. Pure JavaScript, no Phaser, no DOM.

import { PLAYER, TILE, MAP_W, MAP_H, WORLD_W, WORLD_H, POWER_SPEED_MUL } from '../../config.js';

export const TICK_RATE = 30; // simulation steps per second
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_EVERY = 2; // ticks between snapshots (15 Hz)
export const MAX_PLAYERS = 4;
// Player colours by slot. Team Up / Rival use the first 4; Open World uses all 10.
export const TEAM_COLORS = [0x3ef6ff, 0xff4f6d, 0xc56bff, 0x5dff7a, 0xffd34f, 0xff8a3d, 0x4f8bff, 0xff6ed8, 0xb6ff4f, 0xffffff];
export const TEAM_NAMES = ['CYAN', 'RED', 'PURPLE', 'GREEN', 'GOLD', 'ORANGE', 'BLUE', 'PINK', 'LIME', 'WHITE'];
export const PLAYER_HP = 3;

// Restoration stations for Team Up, in tile coordinates
export const TEAMUP_STATIONS = [
  { tx: MAP_W / 2, ty: MAP_H / 2 - 6 },
  { tx: MAP_W / 2 - 17, ty: MAP_H / 2 + 8 },
  { tx: MAP_W / 2 + 17, ty: MAP_H / 2 + 8 },
];

// Match settings the host picks in the room. time is in seconds (0 = no limit).
export const TEAMUP_SETTINGS = {
  time: [
    { value: 300, label: '5 MIN' },
    { value: 420, label: '7 MIN' },
    { value: 600, label: '10 MIN' },
    { value: 0, label: 'OFF' },
  ],
  pixels: [
    { value: 'few', label: 'FEW' },
    { value: 'normal', label: 'NORMAL' },
    { value: 'many', label: 'MANY' },
  ],
  enemies: [
    { value: 'none', label: 'NONE' },
    { value: 'few', label: 'FEW' },
    { value: 'normal', label: 'NORMAL' },
    { value: 'many', label: 'MANY' },
  ],
};
export const DEFAULT_TEAMUP_SETTINGS = { time: 420, pixels: 'normal', enemies: 'normal' };

// Rival (competitive territory): always timed, fewer enemies by default.
export const RIVAL_SETTINGS = {
  time: [
    { value: 180, label: '3 MIN' },
    { value: 300, label: '5 MIN' },
    { value: 420, label: '7 MIN' },
  ],
  pixels: TEAMUP_SETTINGS.pixels,
  enemies: TEAMUP_SETTINGS.enemies,
};
export const DEFAULT_RIVAL_SETTINGS = { time: 300, pixels: 'normal', enemies: 'few' };

// Open World: persistent rooms, no timer. Settings are fixed per room.
export const OPENWORLD_SETTINGS = {
  time: [{ value: 0, label: 'NONE' }],
  pixels: [{ value: 'normal', label: 'NORMAL' }],
  enemies: [{ value: 'few', label: 'FEW' }],
};
export const DEFAULT_OPENWORLD_SETTINGS = { time: 0, pixels: 'normal', enemies: 'few' };

export const MODES = ['teamup', 'rival', 'openworld'];
export const MODE_SETTINGS = {
  teamup: { options: TEAMUP_SETTINGS, defaults: DEFAULT_TEAMUP_SETTINGS },
  rival: { options: RIVAL_SETTINGS, defaults: DEFAULT_RIVAL_SETTINGS },
  openworld: { options: OPENWORLD_SETTINGS, defaults: DEFAULT_OPENWORLD_SETTINGS },
};

// Rival cores in tile coordinates, in the order players are assigned to them
// (2 players get opposite corners).
export const RIVAL_CORES = [
  { tx: 13, ty: 11 },
  { tx: 51, ty: 37 },
  { tx: 51, ty: 11 },
  { tx: 13, ty: 37 },
];

// Open World cores (tile coordinates): ten homes spread over the map
export const OPENWORLD_CORES = [
  { tx: 10, ty: 8 },
  { tx: 32, ty: 7 },
  { tx: 54, ty: 8 },
  { tx: 7, ty: 24 },
  { tx: 22, ty: 24 },
  { tx: 42, ty: 24 },
  { tx: 57, ty: 24 },
  { tx: 10, ty: 40 },
  { tx: 32, ty: 41 },
  { tx: 54, ty: 40 },
];

export const OPENWORLD = {
  maxPlayers: 10,
  maxOwners: 250, // owner ids per room (1..250); the least valuable offline owner is recycled past this
  prismEvery: 240, // seconds between Prisms (one at a time)
  offlineStealCost: 1, // claiming an offline owner's tile costs this many credits
  seatHold: 30, // seconds a disconnected player's seat stays reserved for reconnecting
  saveEvery: 10, // seconds between saves of a changed room
  boardEvery: 2, // seconds between leaderboard broadcasts
  enemies: 3, // monsters on the map at once
  enemiesMany: 4, // ... with 5 or more players in the room
};

// Rival rules (used by the server simulation and the client's prediction / HUD)
export const RIVAL = {
  depositsPerPlayer: 200, // deposits each player would need to fill the map alone
  stealCost: 2, // claiming a rival tile costs this many tile credits (defender's edge)
  checkDrop: 3, // pixels knocked out of a rival by a dash
  checkImmune: 1.4, // seconds a checked player can't be checked again
  checkKnock: 380,
  respawn: 4, // seconds down before respawning at your core
  prismValue: 12, // deposits worth of claims
  prismLoad: 33, // counts as this many carried pixels for slowdown
  prismPickR: 28,
  finalStretch: 30, // last seconds: deposits claim double
  overtime: 20, // one sudden-death extension on a tie
  domination: 0.6, // own this share of the map to win instantly
  leaderBias: 160, // enemies treat the leader as this many px closer
  // Snake tail: carried pixels trail behind you. Walk into a rival's tail and
  // everything you carry joins their tail.
  capacity: 40, // pixels you can carry in Rival (other modes: PLAYER.capacity)
  loadPerPixel: 0.73, // slowdown per pixel, in units of PLAYER.loadSlowdown
  maxLoad: 31, // slowdown cap in the same units (31 => -25.6%)
  tailFirst: 16, // px from the player to the first tail pixel
  tailGap: 10, // px between tail pixels
  tailSkip: 2, // the first tail pixels behind a player don't count as a crash
  tailHitR: 13, // crash distance between a player and a tail pixel
  tailImmune: 1.5, // seconds after a crash before you can crash again
};

// Weight that slows a Rival player down (server and client prediction)
export function rivalLoad(pixels, prism) {
  return Math.min(RIVAL.maxLoad, pixels * RIVAL.loadPerPixel + (prism ? RIVAL.prismLoad : 0));
}

// The path a player walked, sampled every TAIL_STEP px, newest first. Tail
// pixel i sits `first + i * gap` px back along it. The server uses it for tail
// crashes and the client draws the tail from it, so both agree.
export const TAIL_STEP = 4;
export class TailPath {
  constructor(length) {
    this.max = Math.ceil(length / TAIL_STEP) + 2;
    this.pts = [];
  }

  reset(x, y) {
    this.pts.length = 0;
    this.pts.push({ x, y });
  }

  push(x, y) {
    const h = this.pts[0];
    if (!h) return this.reset(x, y);
    const dx = x - h.x;
    const dy = y - h.y;
    const d = Math.hypot(dx, dy);
    if (d > 120) return this.reset(x, y); // teleport (respawn)
    const steps = Math.floor(d / TAIL_STEP);
    for (let k = 1; k <= steps; k++) this.pts.unshift({ x: h.x + (dx / d) * TAIL_STEP * k, y: h.y + (dy / d) * TAIL_STEP * k });
    if (this.pts.length > this.max) this.pts.length = this.max;
  }

  // Point `d` px back along the path (the oldest point if the path is shorter)
  at(d) {
    const pts = this.pts;
    const f = d / TAIL_STEP;
    const i = Math.floor(f);
    if (i >= pts.length - 1) return pts[pts.length - 1];
    const a = pts[i];
    const b = pts[i + 1];
    const k = f - i;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  }
}

// Keep only known values (settings arrive from clients); anything invalid
// keeps the value from `base`.
export function sanitizeSettings(s = {}, base, mode = 'teamup') {
  const { options, defaults } = MODE_SETTINGS[mode] || MODE_SETTINGS.teamup;
  const out = { ...defaults, ...(base || {}) };
  for (const key of Object.keys(options)) {
    if (s && options[key].some((o) => o.value === s[key])) out[key] = s[key];
    if (!options[key].some((o) => o.value === out[key])) out[key] = defaults[key];
  }
  return out;
}

export function newPlayerState(x, y) {
  return { x, y, vx: 0, vy: 0, fx: 1, fy: 0, dashT: 0, dashCd: 0, knockT: 0, invuln: 0, carried: 0, down: false, power: 0, powerT: 0 };
}

function solidAt(map, x, y) {
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return false;
  return map.solid[ty * MAP_W + tx] === 1;
}

function hitsSolid(map, x, y, r) {
  return (
    solidAt(map, x - r, y - r) ||
    solidAt(map, x + r, y - r) ||
    solidAt(map, x - r, y + r) ||
    solidAt(map, x + r, y + r)
  );
}

// Move a circle through the tile grid, sliding along solid tiles and bounds.
// Returns the blocking normal ({ nx, ny }, zero when free).
export function moveCircle(e, dt, map, r = PLAYER.radius) {
  let bx = 0;
  let by = 0;
  const tx = e.x + e.vx * dt;
  const nx = Math.min(WORLD_W - r, Math.max(r, tx));
  if (nx !== tx) bx = -Math.sign(e.vx);
  if (!hitsSolid(map, nx, e.y, r * 0.8)) e.x = nx;
  else {
    bx = -Math.sign(e.vx);
    e.vx *= 0.2;
  }
  const ty = e.y + e.vy * dt;
  const ny = Math.min(WORLD_H - r, Math.max(r, ty));
  if (ny !== ty) by = -Math.sign(e.vy);
  if (!hitsSolid(map, e.x, ny, r * 0.8)) e.y = ny;
  else {
    by = -Math.sign(e.vy);
    e.vy *= 0.2;
  }
  return { nx: bx, ny: by };
}

// Enemy obstacle avoidance: when blocked or not making progress, commit to a
// detour along the obstacle for a short while instead of pushing into it.
// `hit` is moveCircle's result from the previous step.
export function avoidObstacles(e, hit, dt, baseSpeed) {
  if (e.unstick === undefined) {
    e.unstick = 0;
    e.unstickDir = 1;
    e.recentStuck = 0;
    e.stuckCheck = 0.4;
    e.lastX = e.x;
    e.lastY = e.y;
  }
  let nx = hit ? hit.nx : 0;
  let ny = hit ? hit.ny : 0;
  e.stuckCheck -= dt;
  let stuck = false;
  if (e.stuckCheck <= 0) {
    const moved = Math.hypot(e.x - e.lastX, e.y - e.lastY);
    const wanted = Math.hypot(e.vx, e.vy) * 0.4;
    stuck = wanted > 12 && moved < wanted * 0.3;
    e.stuckCheck = 0.4;
    e.lastX = e.x;
    e.lastY = e.y;
  }
  const pushing = (nx || ny) && e.vx * nx + e.vy * ny < 0;
  if (e.unstick <= 0 && (pushing || stuck)) {
    if (!nx && !ny) {
      const l = Math.hypot(e.vx, e.vy) || 1;
      nx = -e.vx / l;
      ny = -e.vy / l;
    }
    const nl = Math.hypot(nx, ny);
    nx /= nl;
    ny /= nl;
    const along = -ny * e.vx + nx * e.vy;
    let dir = along === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(along);
    if (e.recentStuck > 0) dir = -e.unstickDir;
    e.unstickDir = dir;
    e.detourX = -ny * dir + nx * 0.35;
    e.detourY = nx * dir + ny * 0.35;
    e.unstick = stuck ? 0.9 : 0.55;
    e.recentStuck = 1.5;
  }
  if (e.recentStuck > 0) e.recentStuck -= dt;
  if (e.unstick > 0) {
    e.unstick -= dt;
    const s = Math.max(Math.hypot(e.vx, e.vy), baseSpeed * 0.7);
    const l = Math.hypot(e.detourX, e.detourY) || 1;
    e.vx = (e.detourX / l) * s;
    e.vy = (e.detourY / l) * s;
  }
}

// One fixed step of player movement. `input` = { mx, my, dash }.
// Returns true if a dash started this step.
export function stepPlayer(p, input, dt, map) {
  if (p.invuln > 0) p.invuln -= dt;
  if (p.dashCd > 0) p.dashCd -= dt;
  if (p.powerT > 0) {
    p.powerT -= dt;
    if (p.powerT <= 0) p.power = 0;
  }
  if (p.down) {
    p.vx = 0;
    p.vy = 0;
    return false;
  }
  let mx = input.mx || 0;
  let my = input.my || 0;
  const len = Math.hypot(mx, my);
  if (len > 1) {
    mx /= len;
    my /= len;
  }
  let dashed = false;
  if (input.dash && p.dashCd <= 0) {
    if (len > 0.1) {
      p.fx = mx / Math.max(len, 1e-6);
      p.fy = my / Math.max(len, 1e-6);
    }
    const fl = Math.hypot(p.fx, p.fy) || 1;
    p.dashT = PLAYER.dashTime;
    p.dashCd = PLAYER.dashCooldown;
    p.vx = (p.fx / fl) * PLAYER.dashSpeed;
    p.vy = (p.fy / fl) * PLAYER.dashSpeed;
    dashed = true;
  }
  if (p.dashT > 0) {
    p.dashT -= dt;
    if (p.dashT <= 0) {
      p.vx *= 0.45;
      p.vy *= 0.45;
    }
  } else if (p.knockT > 0) {
    p.knockT -= dt;
    const k = Math.pow(0.02, dt);
    p.vx *= k;
    p.vy *= k;
  } else {
    const boost = p.power === 2 ? POWER_SPEED_MUL : 1; // speed power-up
    const load = p.power === 5 ? 0 : p.carried * PLAYER.loadSlowdown; // feather power: no load slowdown
    const speed = PLAYER.speed * boost * (1 - load);
    const k = Math.min(1, dt * PLAYER.accel);
    p.vx += (mx * speed - p.vx) * k;
    p.vy += (my * speed - p.vy) * k;
    if (len > 0.1) {
      p.fx = mx;
      p.fy = my;
    }
  }
  moveCircle(p, dt, map);
  return dashed;
}

export const round1 = (v) => Math.round(v * 10) / 10;

// A spot for a monster to wander to when its target hides at home: on the
// monster's own side of the home (so its path leads away instead of sliding
// around the home's edge), 380-700 px out, on open ground. null if none found.
// `sideways`: the straight-out route got stuck (a wall or tree right outside
// the home), so go off to one side instead, never back across the home (up to ~72 degrees off "away", where a route from the
// home's edge to a spot 380 px out still leads outward).
export function roamSpot(ex, ey, home, map, worldW, worldH, sideways = false) {
  const away = Math.atan2(ey - home.y, ex - home.x);
  const side = Math.random() < 0.5 ? -1 : 1;
  for (let k = 0; k < 24; k++) {
    const turn = sideways ? side * (0.85 + Math.random() * 0.4) * (k % 2 ? -1 : 1) : (Math.random() - 0.5) * (k < 16 ? 1.6 : 2.4);
    const a = away + turn;
    const d = 380 + Math.random() * 320;
    const x = home.x + Math.cos(a) * d;
    const y = home.y + Math.sin(a) * d;
    if (x > 60 && y > 60 && x < worldW - 60 && y < worldH - 60 && map.isFree(x, y)) return { x, y };
  }
  return null;
}
