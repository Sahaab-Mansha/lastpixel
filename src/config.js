// Central tuning values for THE LAST PIXEL.

export const TILE = 32;
export const MAP_W = 64;
export const MAP_H = 48;
export const WORLD_W = TILE * MAP_W;
export const WORLD_H = TILE * MAP_H;
export const CENTER_X = WORLD_W / 2;
export const CENTER_Y = WORLD_H / 2;

export const COLORS = {
  void: 0x080a12,
  cyan: 0x3ef6ff,
  red: 0xff3355,
  purple: 0xb04bff,
  destroyer: 0xff2a6d,
  gold: 0xffd34f,
  white: 0xffffff,
};

export const PIXEL_COLORS = [
  0xff4fd8, 0xffe14f, 0x4fff8a, 0x4fb8ff, 0xff8a3d, 0xa6ff4f, 0xff5e7a, 0xc37bff, 0x4ffff0,
];

export const PLAYER = {
  speed: 215,
  loadSlowdown: 0.00825, // speed lost per carried pixel (20 => -16.5%)
  accel: 14,
  dashSpeed: 640,
  dashTime: 0.17,
  dashCooldown: 1.9,
  lives: 3,
  invuln: 2.0,
  capacity: 20,
  radius: 10,
};

export const ZONE_RADIUS = 84;
export const DEPOSITS_FOR_FULL = 240; // pixels deposited to restore every void tile
export const TARGET_PIXELS_ON_MAP = 100;

// Pre-game options (chosen on the Game Setup screen)
export const SETUP_OPTIONS = {
  time: [
    { value: 0, label: 'OFF' },
    { value: 180, label: '3 MIN' },
    { value: 300, label: '5 MIN' },
    { value: 600, label: '10 MIN' },
  ],
  pixels: [
    { value: 60, label: 'FEW' },
    { value: 100, label: 'NORMAL' },
    { value: 150, label: 'MANY' },
  ],
  enemies: [
    { value: 'none', label: 'NONE' },
    { value: 'few', label: 'FEW' },
    { value: 'normal', label: 'NORMAL' },
    { value: 'many', label: 'MANY' },
  ],
};
export const DEFAULT_SETUP = { time: 0, pixels: 100, enemies: 'normal' };
export const MILESTONES = [0.25, 0.5, 0.75, 1];

// Home power-ups: one appears inside a home zone every so often.
// `code` is the compact id used on the network.
export const POWERS = {
  magnet: { code: 1, dur: 12, color: 0xff5cf0, css: '#ff5cf0', label: 'MAGNET', sub: 'Nearby pixels fly to you' },
  speed: { code: 2, dur: 10, color: 0xffd34f, css: '#ffd34f', label: 'SPEED BOOST', sub: '+40% movement speed' },
  shield: { code: 3, dur: 15, color: 0x5dff7a, css: '#5dff7a', label: 'SHIELD', sub: 'Blocks the next hit' },
  freeze: { code: 4, dur: 6, color: 0x7af0ff, css: '#7af0ff', label: 'FREEZE', sub: 'Chasers and glitches are frozen' },
  feather: { code: 5, dur: 14, color: 0xc8b6ff, css: '#c8b6ff', label: 'FEATHER', sub: 'No load slowdown, dashes keep your pixels' },
};
export const POWER_BY_CODE = [null, 'magnet', 'speed', 'shield', 'freeze', 'feather'];
export const POWER_ORB_LIFE = 16; // seconds an untouched power-up orb stays before vanishing
export const DASH_DROP = 2; // carried pixels shaken loose by each dash
export const POWER_SPEED_MUL = 1.4;
export const POWER_MAGNET_R = 170;
export const POWER_SPAWN_MIN = 22; // seconds between power-ups
export const POWER_SPAWN_MAX = 32;

export const SCORE = {
  collect: 10,
  deposit: 50,
  repair: 15,
  stun: 25,
  milestone: 500,
  victory: 5000,
  lifeBonus: 1000,
};

// Pixel skins. `unlock` keys are evaluated in systems/Achievements.js.
export const SKINS = [
  { id: 'cyan', name: 'Last Light', color: 0x3ef6ff, unlock: null, hint: 'Always yours' },
  { id: 'ember', name: 'Ember', color: 0xff8a3d, unlock: 'collect300', hint: 'Collect 300 pixels in total' },
  { id: 'verdant', name: 'Verdant', color: 0x5dff7a, unlock: 'half', hint: 'Reach 50% reconstruction' },
  { id: 'ghost', name: 'Ghost', color: 0xe8f0ff, unlock: 'survive240', hint: 'Survive 4 minutes in one run' },
  { id: 'gold', name: 'Gilded', color: 0xffd34f, unlock: 'score15k', hint: 'Score 15,000 in one run' },
  { id: 'rose', name: 'Neon Rose', color: 0xff4fd8, unlock: 'games5', hint: 'Play 5 solo runs' },
  { id: 'acid', name: 'Acid', color: 0xb4ff3a, unlock: 'collect1000', hint: 'Collect 1,000 pixels in total' },
  { id: 'frost', name: 'Frost', color: 0x8fd8ff, unlock: 'survive420', hint: 'Survive 7 minutes in one run' },
  { id: 'crimson', name: 'Crimson', color: 0xff3b4f, unlock: 'score30k', hint: 'Score 30,000 in one run' },
  { id: 'violet', name: 'Void Walker', color: 0xa86bff, unlock: 'online3', hint: 'Finish 3 online matches' },
  { id: 'onyx', name: 'Onyx', color: 0x4a5070, unlock: 'onlineWin', hint: 'Win a Rival match' },
  { id: 'prism', name: 'Prism', color: 0xffffff, unlock: 'win', hint: 'Restore the world to 100%', prism: true },
];

// Terrain palettes: [base, light, dark, accent]
export const TERRAIN = {
  deep: [0x1d4fb8, 0x2a63d4, 0x173f96, 0x3f86ff],
  water: [0x2a84e8, 0x46a3ff, 0x2370c9, 0xa8dcff],
  sand: [0xf0cf7a, 0xffe199, 0xd6b25f, 0xfff1c4],
  grass: [0x45c25a, 0x5fd970, 0x37a64b, 0xb5ff7a],
  forest: [0x2f9a4b, 0x3cb35a, 0x24803c, 0x7be38a],
  meadow: [0x6fd65a, 0x86e86c, 0x5ab84a, 0xff8ad8],
  rock: [0x8f8296, 0xa596a8, 0x76697e, 0xc9b8c9],
  road: [0xc9b9a3, 0xddd0bc, 0xae9f8a, 0xf2e8d8],
  bridge: [0xb07a45, 0xc98f55, 0x8f5f33, 0xe0aa6e],
  plaza: [0xa9a5d6, 0xbdb9e6, 0x8f8bc2, 0x3ef6ff],
};

// Minimap colours per terrain (CSS strings)
export const TERRAIN_CSS = Object.fromEntries(
  Object.entries(TERRAIN).map(([k, v]) => [k, '#' + v[0].toString(16).padStart(6, '0')])
);

export const DEPTH = {
  background: 0,
  debris: 1,
  tiles: 2,
  zone: 3,
  hazard: 4,
  ambient: 5,
  collectible: 90,
  sorted: 100, // + y / 10
  trail: 290,
  fx: 400,
  overlay: 500,
};

export const sortDepth = (y) => DEPTH.sorted + y / 10;
