// A tiny 5x7 pixel font rendered to canvas: used for the title and banners so
// the UI keeps a crisp pixel look without loading web fonts.

const G = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  J: ['..###', '...#.', '...#.', '...#.', '#..#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '%': ['##..#', '##..#', '...#.', '..#..', '.#...', '#..##', '#..##'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.....', '..#..'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  ':': ['.....', '..#..', '.....', '.....', '.....', '..#..', '.....'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

// Returns the list of lit pixels for a line of text: [{x, y}], plus size.
export function layoutText(text) {
  const pts = [];
  let x = 0;
  for (const ch of text.toUpperCase()) {
    const g = G[ch] || G[' '];
    const w = ch === ' ' ? 3 : 5;
    g.forEach((row, y) => {
      for (let i = 0; i < 5; i++) if (row[i] === '#') pts.push({ x: x + i, y });
    });
    x += w + 1;
  }
  return { pts, w: Math.max(1, x - 1), h: 7 };
}

// Draw text into a canvas with a solid colour (or a per-pixel colour function).
export function drawPixelText(canvas, text, scale, color) {
  const { pts, w, h } = layoutText(text);
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  pts.forEach((p, i) => {
    ctx.fillStyle = typeof color === 'function' ? color(p, i) : color;
    ctx.fillRect(p.x * scale, p.y * scale, scale - Math.max(1, scale / 6), scale - Math.max(1, scale / 6));
  });
}

const TITLE_COLORS = ['#ff4fd8', '#ffe14f', '#4fff8a', '#4fb8ff', '#ff8a3d', '#c37bff'];

// Animated title: scattered pixels fly in and assemble THE LAST PIXEL.
export class TitleAnimation {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    const l1 = layoutText('THE LAST');
    const l2 = layoutText('PIXEL');
    this.cols = Math.max(l1.w, l2.w);
    this.rows = 7 + 3 + 7;
    this.pixels = [];
    const off1 = Math.floor((this.cols - l1.w) / 2);
    const off2 = Math.floor((this.cols - l2.w) / 2);
    l1.pts.forEach((p) => this.pixels.push({ tx: p.x + off1, ty: p.y, color: '#e8f0ff', line: 0 }));
    l2.pts.forEach((p) => this.pixels.push({ tx: p.x + off2, ty: p.y + 10, color: '#3ef6ff', line: 1 }));
    this.running = false;
  }

  start() {
    this.resize();
    this.pixels.forEach((p) => {
      p.sx = Math.random() * this.cols;
      p.sy = Math.random() * this.rows * 2 - this.rows / 2;
      p.delay = Math.random() * 0.6;
      p.glitch = 0;
    });
    this.t0 = performance.now();
    if (!this.running) {
      this.running = true;
      const loop = () => {
        if (!this.running) return;
        this.draw();
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
  }

  stop() {
    this.running = false;
  }

  resize() {
    const maxW = Math.min(window.innerWidth * 0.86, 640);
    this.scale = Math.max(3, Math.floor(maxW / this.cols));
    this.canvas.width = this.cols * this.scale;
    this.canvas.height = this.rows * this.scale;
  }

  draw() {
    const ctx = this.ctx;
    const s = this.scale;
    const t = (performance.now() - this.t0) / 1000;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const gap = Math.max(1, Math.floor(s / 6));
    this.pixels.forEach((p, i) => {
      let k = Math.min(1, Math.max(0, (t - p.delay) / 1.1));
      k = 1 - Math.pow(1 - k, 3);
      let x = p.sx + (p.tx - p.sx) * k;
      let y = p.sy + (p.ty - p.sy) * k;
      if (k >= 1 && Math.random() < 0.0015) p.glitch = 0.12;
      let color = p.color;
      if (p.glitch > 0) {
        p.glitch -= 1 / 60;
        x += (Math.random() - 0.5) * 1.5;
        color = TITLE_COLORS[i % TITLE_COLORS.length];
      } else if (p.line === 1) {
        // Shimmer wave across PIXEL
        const wave = Math.sin(t * 2.2 - p.tx * 0.35);
        if (wave > 0.92) color = TITLE_COLORS[(p.tx + p.ty) % TITLE_COLORS.length];
      }
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(x * s), Math.round(y * s), s - gap, s - gap);
    });
  }
}
