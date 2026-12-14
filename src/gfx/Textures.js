// Procedural pixel-art textures. Everything visible in the game is drawn here
// at boot time, so there are no image downloads.

import { TERRAIN, TILE, SKINS } from '../config.js';
import { mulberry32 } from '../core/Random.js';
import { TEAM_COLORS } from '../net/sim/shared.js';

export const hex = (n) => '#' + (n >>> 0).toString(16).padStart(6, '0');

export function shade(color, f) {
  let r = (color >> 16) & 255;
  let g = (color >> 8) & 255;
  let b = color & 255;
  if (f >= 0) {
    r += (255 - r) * f;
    g += (255 - g) * f;
    b += (255 - b) * f;
  } else {
    r *= 1 + f;
    g *= 1 + f;
    b *= 1 + f;
  }
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
}

function make(scene, key, w, h, fn) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  fn(ctx, w, h);
  if (scene.textures.exists(key)) scene.textures.remove(key);
  scene.textures.addCanvas(key, c);
}

function rect(ctx, color, x, y, w, h, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = typeof color === 'number' ? hex(color) : color;
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 1;
}

function drawMap(ctx, rows, pal, s, ox = 0, oy = 0) {
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const col = pal[row[x]];
      if (col == null) continue;
      rect(ctx, col, ox + x * s, oy + y * s, s, s);
    }
  });
}

// ---------------------------------------------------------------- characters

const PLAYER_MAP = [
  '..BBBB..',
  '.BHHBBB.',
  'BHBBBBBD',
  'BBWEBWED',
  'BBEEBEED',
  'BBBBBBBD',
  '.BBBBDD.',
  '..D..D..',
];

const CHASER_MAP = [
  'D.BBBB.D',
  '.BBBBBB.',
  'BHBBBBBB',
  'BEEBBEEB',
  'BBYBBYBB',
  'BBBBBBBB',
  'BDWDDWDB',
  'D.D..D.D',
];

const GLITCH_MAP = [
  '.BB.BBB.',
  'BHBBB.BB',
  'BBYBBYB.',
  '.BEBBEBB',
  'BB.BBBBB',
  'BBBDDB.B',
  '.BB.BBB.',
  'B..B..B.',
];

const DESTROYER_MAP = [
  'D..........D',
  'DD........DD',
  '.DBBBBBBBBD.',
  '.BBHHBBBBBB.',
  'BBHBBBBBBBBB',
  'BBYYBBBBYYBB',
  'BBYEBBBBEYBB',
  'BBBBBBBBBBBB',
  'BBDDDDDDDDBB',
  'BBDWDWDWDWBB',
  '.BBBBBBBBBB.',
  '..DD....DD..',
];

function makeCharacter(scene, key, map, color, s, extra = {}) {
  const pal = {
    B: color,
    H: shade(color, 0.5),
    D: shade(color, -0.45),
    E: 0x0a0c18,
    W: 0xffffff,
    Y: extra.eye ?? 0xffffff,
  };
  make(scene, key, map[0].length * s, map.length * s, (ctx) => drawMap(ctx, map, pal, s));
}

// --------------------------------------------------------------------- tiles

function tileVariant(ctx, type, rand) {
  const [base, light, dark, accent] = TERRAIN[type];
  const C = 4; // cell size (8x8 cells per tile)
  const n = TILE / C;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let col = base;
      const r = rand();
      switch (type) {
        case 'water':
        case 'deep': {
          if (r < 0.12) col = dark;
          if ((y === 2 || y === 6) && ((x + y) % 5 === 0 || (x + y) % 5 === 1) && rand() < 0.8) col = light;
          if (r > 0.985) col = accent;
          break;
        }
        case 'road': {
          const row = Math.floor(y / 2);
          const off = row % 2 ? 2 : 0;
          if (y % 2 === 1 && rand() < 0.15) col = dark;
          else if ((x + off) % 4 === 0) col = dark;
          else if (r < 0.18) col = light;
          break;
        }
        case 'bridge': {
          if (y % 3 === 2) col = dark;
          else if (r < 0.2) col = light;
          if ((x === 0 || x === n - 1) && y % 3 !== 2) col = shade(dark, -0.2);
          break;
        }
        case 'plaza': {
          const checker = (Math.floor(x / 2) + Math.floor(y / 2)) % 2;
          col = checker ? base : light;
          if (r < 0.05) col = dark;
          break;
        }
        case 'meadow': {
          if (r < 0.2) col = light;
          else if (r < 0.32) col = dark;
          else if (r > 0.95) col = rand() < 0.5 ? accent : 0xfff27a;
          break;
        }
        case 'rock': {
          if (r < 0.18) col = dark;
          else if (r < 0.32) col = light;
          else if (r > 0.97) col = accent;
          break;
        }
        case 'sand': {
          if (r < 0.15) col = light;
          else if (r < 0.25) col = dark;
          else if (r > 0.985) col = accent;
          break;
        }
        default: {
          // grass / forest
          if (r < 0.2) col = light;
          else if (r < 0.34) col = dark;
          else if (r > 0.975) col = accent;
        }
      }
      rect(ctx, col, x * C, y * C, C, C);
    }
  }
  // tiny grass blades
  if (type === 'grass' || type === 'forest' || type === 'meadow') {
    for (let i = 0; i < 4; i++) {
      const bx = Math.floor(rand() * (TILE - 2));
      const by = Math.floor(rand() * (TILE - 4));
      rect(ctx, light, bx, by, 2, 4);
    }
  }
}

export const TILE_VARIANTS = 4;

function makeTiles(scene) {
  const rand = mulberry32(7331);
  Object.keys(TERRAIN).forEach((type) => {
    for (let v = 0; v < TILE_VARIANTS; v++) {
      make(scene, `tile_${type}_${v}`, TILE, TILE, (ctx) => tileVariant(ctx, type, rand));
    }
  });
  for (let v = 0; v < TILE_VARIANTS; v++) {
    make(scene, `tile_corrupt_${v}`, TILE, TILE, (ctx) => {
      rect(ctx, 0x1a0b2e, 0, 0, TILE, TILE);
      for (let y = 0; y < TILE; y += 4) {
        for (let x = 0; x < TILE; x += 4) {
          const r = rand();
          if (r < 0.25) rect(ctx, 0x3d1666, x, y, 4, 4);
          else if (r < 0.3) rect(ctx, 0x8a2be2, x, y, 4, 4);
          else if (r < 0.32) rect(ctx, 0xff3df0, x, y, 4, 4);
        }
      }
      const sy = Math.floor(rand() * 7) * 4;
      rect(ctx, 0xb04bff, 0, sy, TILE, 2, 0.6);
    });
  }
  // The void the world starts as
  make(scene, 'void', TILE * 2, TILE * 2, (ctx) => {
    rect(ctx, 0x080a12, 0, 0, TILE * 2, TILE * 2);
    rect(ctx, 0x131828, 0, 0, 2, 2);
    rect(ctx, 0x131828, TILE, TILE, 2, 2);
    rect(ctx, 0x0d1120, TILE, 0, 2, 2);
    rect(ctx, 0x0d1120, 0, TILE, 2, 2);
  });
  for (let v = 0; v < 4; v++) {
    make(scene, `debris_${v}`, 24, 24, (ctx) => {
      for (let i = 0; i < 7; i++) {
        const x = Math.floor(rand() * 6) * 4;
        const y = Math.floor(rand() * 6) * 4;
        rect(ctx, rand() < 0.5 ? 0x1b2033 : 0x262c44, x, y, 4, 4);
      }
    });
  }
}

// --------------------------------------------------------------- decorations

function blob(ctx, cx, cy, r, s, colorFn) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r * r) {
        const col = colorFn(dx / r, dy / r);
        if (col != null) rect(ctx, col, x * s, y * s, s, s);
      }
    }
  }
}

function makeDecorations(scene) {
  const rand = mulberry32(99);
  const S = 3;

  // Round tree (2 colour variants)
  [
    [0x3fbf55, 0x78e86f, 0x2a8a3f],
    [0x58c94a, 0xa8f06a, 0x3c9a35],
  ].forEach(([b, l, d], i) => {
    make(scene, `tree_${i}`, 15 * S, 20 * S, (ctx) => {
      rect(ctx, 0x000000, 3 * S, 18 * S, 9 * S, 2 * S, 0.25);
      rect(ctx, 0x7a4a2a, 6 * S, 11 * S, 3 * S, 8 * S);
      rect(ctx, 0x5a3418, 8 * S, 11 * S, 1 * S, 8 * S);
      blob(ctx, 7, 6.5, 6.6, S, (nx, ny) => {
        const v = nx + ny + (rand() - 0.5) * 0.5;
        if (v < -0.6) return l;
        if (v > 0.55) return d;
        return rand() < 0.05 ? 0xff6b8a : b;
      });
    });
  });

  make(scene, 'pine', 13 * S, 21 * S, (ctx) => {
    rect(ctx, 0x000000, 2 * S, 19 * S, 9 * S, 2 * S, 0.25);
    rect(ctx, 0x6a3f22, 5 * S, 16 * S, 3 * S, 4 * S);
    for (let layer = 0; layer < 3; layer++) {
      const top = layer * 5;
      for (let y = 0; y < 7; y++) {
        const half = Math.floor((y + 1) * 0.85) + layer;
        for (let x = 6 - half; x <= 6 + half; x++) {
          if (x < 0 || x > 12) continue;
          const col = x < 6 ? 0x2f9a55 : 0x1f7a42;
          rect(ctx, y === 0 && x === 6 ? 0x6fe08a : col, x * S, (top + y) * S, S, S);
        }
      }
    }
  });

  make(scene, 'bush', 9 * S, 6 * S, (ctx) => {
    blob(ctx, 4, 3.4, 3.6, S, (nx, ny) => {
      if (ny > 0.75) return null;
      if (rand() < 0.08) return 0xff4f6a;
      return nx + ny < -0.4 ? 0x74e26a : 0x3fb355;
    });
  });

  const flowerCols = [0xff6bd5, 0xffe14f, 0xff7a4f, 0x9f7bff, 0xffffff];
  for (let v = 0; v < 3; v++) {
    make(scene, `flowers_${v}`, 10 * S, 8 * S, (ctx) => {
      for (let i = 0; i < 4; i++) {
        const x = 1 + Math.floor(rand() * 8);
        const y = 2 + Math.floor(rand() * 4);
        const c = flowerCols[(v + i) % flowerCols.length];
        rect(ctx, 0x2f8a3c, x * S, (y + 1) * S, S, 2 * S);
        rect(ctx, c, (x - 1) * S, y * S, 3 * S, S);
        rect(ctx, c, x * S, (y - 1) * S, S, 3 * S);
        rect(ctx, 0xfff6c2, x * S, y * S, S, S);
      }
    });
  }

  make(scene, 'rock', 8 * S, 6 * S, (ctx) => {
    blob(ctx, 4, 3.5, 3.4, S, (nx, ny) => (ny < -0.2 ? 0xb4b2cc : nx + ny > 0.5 ? 0x6c6a86 : 0x8e8ca8));
  });

  make(scene, 'cactus', 9 * S, 13 * S, (ctx) => {
    const g = 0x3dbb6a;
    const d = 0x2a8a4c;
    rect(ctx, g, 3 * S, 1 * S, 3 * S, 12 * S);
    rect(ctx, d, 5 * S, 1 * S, 1 * S, 12 * S);
    rect(ctx, g, 0, 4 * S, 2 * S, 4 * S);
    rect(ctx, g, 1 * S, 7 * S, 2 * S, 2 * S);
    rect(ctx, g, 7 * S, 3 * S, 2 * S, 4 * S);
    rect(ctx, g, 6 * S, 6 * S, 2 * S, 2 * S);
    rect(ctx, 0xff5fa8, 4 * S, 0, S, S);
  });

  make(scene, 'lily', 8 * S, 6 * S, (ctx) => {
    blob(ctx, 4, 3, 3, S, (nx, ny) => (nx > 0.1 && ny < -0.1 && nx + ny > 0 ? null : 0x3fc46a));
    rect(ctx, 0xff8ad8, 3 * S, 2 * S, 2 * S, 2 * S);
    rect(ctx, 0xffffff, 3 * S, 2 * S, S, S);
  });

  // Houses: three roof colours
  [0xff5470, 0x4f8cff, 0xb36bff].forEach((roof, i) => {
    make(scene, `house_${i}`, 14 * S, 15 * S, (ctx) => {
      rect(ctx, 0x000000, 1 * S, 13 * S, 13 * S, 2 * S, 0.25);
      rect(ctx, 0xf4ead2, 2 * S, 7 * S, 10 * S, 7 * S);
      rect(ctx, 0xd8c9a8, 10 * S, 7 * S, 2 * S, 7 * S);
      for (let y = 0; y < 6; y++) {
        const x0 = 6 - y;
        const x1 = 7 + y;
        rect(ctx, y === 0 ? shade(roof, 0.4) : roof, x0 * S, (1 + y) * S, (x1 - x0 + 1) * S, S);
        rect(ctx, shade(roof, -0.35), x1 * S, (1 + y) * S, S, S);
      }
      rect(ctx, shade(roof, -0.35), 0, 7 * S, 14 * S, S);
      rect(ctx, 0x7a4a2a, 6 * S, 10 * S, 2 * S, 4 * S);
      rect(ctx, 0xffd85a, 3 * S, 9 * S, 2 * S, 2 * S);
      rect(ctx, 0xffd85a, 9 * S, 9 * S, 2 * S, 2 * S);
      rect(ctx, 0x8a8aa0, 10 * S, 2 * S, 2 * S, 3 * S);
    });
  });

  make(scene, 'tower', 9 * S, 22 * S, (ctx) => {
    rect(ctx, 0x000000, 0, 20 * S, 9 * S, 2 * S, 0.25);
    rect(ctx, 0xc9c4e6, 1 * S, 5 * S, 7 * S, 16 * S);
    rect(ctx, 0x9e98c4, 6 * S, 5 * S, 2 * S, 16 * S);
    for (let y = 7; y < 20; y += 4) rect(ctx, 0x8a84b2, 1 * S, y * S, 7 * S, S);
    rect(ctx, 0x6f69a0, 0, 3 * S, 9 * S, 2 * S);
    for (let x = 0; x < 9; x += 2) rect(ctx, 0x6f69a0, x * S, 2 * S, S, S);
    rect(ctx, 0x3ef6ff, 3 * S, 0, 3 * S, 2 * S);
    rect(ctx, 0xffffff, 4 * S, 0, S, S);
    rect(ctx, 0x3ef6ff, 4 * S, 10 * S, S, 2 * S);
    rect(ctx, 0x6a4a3a, 3 * S, 17 * S, 3 * S, 4 * S);
  });

  make(scene, 'lamp', 5 * S, 14 * S, (ctx) => {
    rect(ctx, 0x3a3f5c, 2 * S, 3 * S, S, 10 * S);
    rect(ctx, 0x2a2e44, 1 * S, 13 * S, 3 * S, S);
    rect(ctx, 0x3a3f5c, 1 * S, 3 * S, 3 * S, S);
    rect(ctx, 0xffe680, 1 * S, 0, 3 * S, 3 * S);
    rect(ctx, 0xffffff, 2 * S, 1 * S, S, S);
  });

  [
    [0x3ef6ff, 0xb8fdff],
    [0xff6bd5, 0xffc4ef],
  ].forEach(([c, l], i) => {
    make(scene, `crystal_${i}`, 9 * S, 12 * S, (ctx) => {
      rect(ctx, 0x000000, 1 * S, 11 * S, 7 * S, S, 0.25);
      const shards = [
        [4, 0, 2, 11],
        [1, 4, 2, 7],
        [6, 3, 2, 8],
      ];
      shards.forEach(([x, y, w, h]) => {
        rect(ctx, c, x * S, y * S, w * S, h * S);
        rect(ctx, l, x * S, y * S, S, h * S);
        rect(ctx, shade(c, -0.4), (x + w - 1) * S, (y + 1) * S, S, (h - 1) * S);
      });
    });
  });

  // Ruins (start of the game) and the pillars they become
  for (let v = 0; v < 2; v++) {
    make(scene, `ruin_${v}`, 10 * S, 12 * S, (ctx) => {
      rect(ctx, 0x000000, 0, 10 * S, 10 * S, 2 * S, 0.35);
      const h = v ? 7 : 9;
      rect(ctx, 0x2a2f48, 1 * S, (11 - h) * S, 8 * S, h * S);
      rect(ctx, 0x363c5c, 1 * S, (11 - h) * S, 3 * S, h * S);
      rect(ctx, 0x1d2136, 7 * S, (11 - h) * S, 2 * S, h * S);
      for (let i = 0; i < 6; i++) {
        rect(ctx, 0x080a12, (1 + Math.floor(rand() * 8)) * S, (11 - h + Math.floor(rand() * 3)) * S, S, S);
      }
      rect(ctx, 0x1d2136, 4 * S, (12 - h) * S, S, 4 * S);
      rect(ctx, 0x2a2f48, (v ? 8 : 0) * S, 10 * S, 2 * S, S);
    });
  }
  [0x3ef6ff, 0xff6bd5, 0xffd34f, 0x5dff7a].forEach((gem, i) => {
    make(scene, `pillar_${i}`, 10 * S, 19 * S, (ctx) => {
      rect(ctx, 0x000000, 0, 17 * S, 10 * S, 2 * S, 0.25);
      rect(ctx, 0xe9e4ff, 1 * S, 4 * S, 8 * S, 14 * S);
      rect(ctx, 0xffffff, 1 * S, 4 * S, 2 * S, 14 * S);
      rect(ctx, 0xb9b2e0, 7 * S, 4 * S, 2 * S, 14 * S);
      for (let x = 3; x < 7; x += 2) rect(ctx, 0xcfc8f0, x * S, 6 * S, S, 10 * S);
      rect(ctx, 0xcfc8f0, 0, 3 * S, 10 * S, 2 * S);
      rect(ctx, 0xcfc8f0, 0, 16 * S, 10 * S, 2 * S);
      rect(ctx, gem, 3 * S, 0, 4 * S, 3 * S);
      rect(ctx, 0xffffff, 3 * S, 0, S, S);
      rect(ctx, gem, 0, 9 * S, 10 * S, S);
    });
  });

  // The core at the heart of the restoration zone
  make(scene, 'core', 12 * S, 18 * S, (ctx) => {
    const pts = [
      [5, 0, 2, 18],
      [4, 2, 4, 14],
      [3, 5, 6, 8],
      [2, 7, 8, 4],
    ];
    pts.forEach(([x, y, w, h], i) => rect(ctx, [0x9ffcff, 0x3ef6ff, 0x22c6e0, 0x1590b0][i], x * S, y * S, w * S, h * S));
    rect(ctx, 0xffffff, 5 * S, 2 * S, S, 10 * S);
  });
}

// ------------------------------------------------------------------ effects

function makeEffects(scene) {
  make(scene, 'glow', 64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.45)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
  make(scene, 'softglow', 128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.5)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.15)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
  make(scene, 'px', 12, 12, (ctx) => {
    rect(ctx, 0x0a0c18, 0, 0, 12, 12);
    rect(ctx, 0xdddddd, 1, 1, 10, 10);
    rect(ctx, 0xffffff, 1, 1, 10, 3);
    rect(ctx, 0xffffff, 1, 1, 3, 10);
    rect(ctx, 0xa8a8a8, 8, 4, 3, 7);
    rect(ctx, 0xa8a8a8, 4, 8, 7, 3);
  });
  make(scene, 'dot', 4, 4, (ctx) => rect(ctx, 0xffffff, 0, 0, 4, 4));
  make(scene, 'heart', 9 * 3, 8 * 3, (ctx) =>
    drawMap(
      ctx,
      ['.OO...OO.', 'ORRO.ORRO', 'ORWRRRRRO', 'ORRRRRRRO', '.ORRRRRO.', '..ORRRO..', '...ORO...', '....O....'],
      { O: 0x3a0612, R: 0xff3355, W: 0xffffff },
      3
    )
  );
  // Home power-up icons
  const powPal = { O: 0x0a0618, W: 0xffffff, M: 0xff5cf0, Y: 0xffd34f, G: 0x5dff7a, C: 0x7af0ff, F: 0xc8b6ff };
  const powMaps = {
    pow_magnet: ['.........', 'OOOO.OOOO', 'OWWO.OWWO', 'OMMO.OMMO', 'OMMO.OMMO', 'OMMOOOMMO', 'OMMMMMMMO', '.OMMMMMO.', '..OOOOO..'],
    pow_speed: ['....OOOO.', '...OYYO..', '..OYYO...', '.OYYYOOO.', 'OYYYYYYO.', '.OOOYYO..', '...OYO...', '..OYO....', '..OO.....'],
    pow_freeze: ['O...O...O', '.OC.C.CO.', '..OCCCO..', '.CCCWCCC.', 'OCCWWWCCO', '.CCCWCCC.', '..OCCCO..', '.OC.C.CO.', 'O...O...O'],
    pow_feather: ['......OO.', '.....OFFO', '....OFFWO', '...OFFWFO', '..OFFWFO.', '.OFFWFO..', '.OFWFO...', 'OWOO.....', 'O........'],
    pow_shield: ['OOOOOOOOO', 'OGGGWGGGO', 'OGGGWGGGO', 'OGGGWGGGO', '.OGGWGGO.', '.OGGGGGO.', '..OGGGO..', '...OGO...', '....O....'],
  };
  for (const [key, rows] of Object.entries(powMaps)) make(scene, key, 27, 27, (ctx) => drawMap(ctx, rows, powPal, 3));
  make(scene, 'spark', 2, 2, (ctx) => rect(ctx, 0xffffff, 0, 0, 2, 2));
  make(scene, 'star', 9, 9, (ctx) => {
    rect(ctx, 0xffffff, 3, 0, 3, 9);
    rect(ctx, 0xffffff, 0, 3, 9, 3);
  });
  make(scene, 'ring', 128, 128, (ctx) => {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(64, 64, 60, 0, Math.PI * 2);
    ctx.stroke();
  });
  make(scene, 'shadow', 24, 8, (ctx) => {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(12, 4, 12, 4, 0, 0, Math.PI * 2);
    ctx.fill();
  });
  make(scene, 'beam', 32, 256, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 32, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 256);
    const v = ctx.createLinearGradient(0, 0, 0, 256);
    v.addColorStop(0, 'rgba(0,0,0,1)');
    v.addColorStop(0.6, 'rgba(0,0,0,0)');
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, 32, 256);
  });
}

export function makeSkinTexture(scene, skin) {
  const color = skin.prism ? 0xffffff : skin.color;
  makeCharacter(scene, `player_${skin.id}`, PLAYER_MAP, color, 3);
}

export function generateTextures(scene) {
  SKINS.forEach((skin) => makeSkinTexture(scene, skin));
  // Online identities, one per colour slot (shared.js TEAM_COLORS)
  TEAM_COLORS.forEach((c, i) => makeCharacter(scene, `player_team${i}`, PLAYER_MAP, c, 3));
  makeCharacter(scene, 'player_down', PLAYER_MAP, 0x59607e, 3);
  makeCharacter(scene, 'chaser', CHASER_MAP, 0xff3355, 3, { eye: 0xfff27a });
  makeCharacter(scene, 'glitch', GLITCH_MAP, 0xb04bff, 3, { eye: 0x4ffff0 });
  makeCharacter(scene, 'destroyer', DESTROYER_MAP, 0xd81b60, 4, { eye: 0xffe14f });
  makeTiles(scene);
  makeDecorations(scene);
  makeEffects(scene);
}

// Draws the pixel character into a plain canvas for DOM previews (skins menu).
export function drawSkinPreview(canvas, skin, scale = 6) {
  canvas.width = 8 * scale;
  canvas.height = 8 * scale;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const color = skin.color;
  drawMap(
    ctx,
    PLAYER_MAP,
    { B: color, H: shade(color, 0.5), D: shade(color, -0.45), E: 0x0a0c18, W: 0xffffff },
    scale
  );
}
