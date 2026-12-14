// Procedural audio: every sound and the adaptive soundtrack are synthesized
// with the Web Audio API, so there are no audio files to license or load.

import { store } from './Storage.js';

const A_MINOR_PENTA = [0, 3, 5, 7, 10];
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

// i - VI - III - VII in A minor (Am, F, C, G), as midi roots + chord tones
const PROGRESSION = [
  { root: 45, tones: [57, 60, 64] },
  { root: 41, tones: [57, 60, 65] },
  { root: 48, tones: [55, 60, 64] },
  { root: 43, tones: [55, 59, 62] },
];

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.musicOn = false;
    this.intensity = 0; // 0..4, rises with reconstruction milestones
    this.progress = 0; // 0..1 reconstruction, opens the music filter
    this.mode = 'menu';
    this.step = 0;
    this.nextTime = 0;
    this.timer = null;
    this.lastPlayed = {};
    this.ducked = false;
  }

  // Must be called from a user gesture (browser autoplay rules).
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      const c = this.ctx;
      this.master = c.createGain();
      this.comp = c.createDynamicsCompressor();
      this.comp.threshold.value = -14;
      this.comp.ratio.value = 4;
      this.master.connect(this.comp).connect(c.destination);
      this.sfxGain = c.createGain();
      this.sfxGain.connect(this.master);
      this.musicGain = c.createGain();
      this.musicFilter = c.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 900;
      this.musicFilter.Q.value = 0.7;
      this.musicGain.connect(this.musicFilter).connect(this.master);
      this.delay = c.createDelay(1);
      this.delay.delayTime.value = 0.36;
      this.delayFb = c.createGain();
      this.delayFb.gain.value = 0.32;
      this.delayOut = c.createGain();
      this.delayOut.gain.value = 0.35;
      this.delay.connect(this.delayFb).connect(this.delay);
      this.delay.connect(this.delayOut).connect(this.musicFilter);
      this.noiseBuf = this.makeNoise();
      this.applySettings();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  makeNoise() {
    const len = this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  applySettings() {
    if (!this.ctx) return;
    const s = store.settings;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.muted ? 0 : 0.9, t, 0.05);
    this.sfxGain.gain.setTargetAtTime(s.sfx, t, 0.05);
    this.musicGain.gain.setTargetAtTime(s.music * (this.ducked ? 0.35 : 1) * 0.55, t, 0.15);
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  setDucked(on) {
    this.ducked = on;
    this.applySettings();
  }

  // ---------- building blocks ----------
  tone({ freq, type = 'square', dur = 0.12, vol = 0.2, attack = 0.005, slide = 0, delay = 0, dest, filter }) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = o;
    if (filter) {
      const f = c.createBiquadFilter();
      f.type = filter.type || 'lowpass';
      f.frequency.value = filter.freq;
      node.connect(f);
      node = f;
    }
    node.connect(g).connect(dest || this.sfxGain);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  noise({ dur = 0.2, vol = 0.2, freq = 1200, endFreq, q = 1, type = 'bandpass', delay = 0, dest }) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (endFreq) f.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest || this.sfxGain);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  throttle(name, ms) {
    const now = performance.now();
    if (this.lastPlayed[name] && now - this.lastPlayed[name] < ms) return true;
    this.lastPlayed[name] = now;
    return false;
  }

  // ---------- sound effects ----------
  collect(combo = 0) {
    if (this.throttle('collect', 30)) return;
    const idx = combo % 10;
    const n = 72 + A_MINOR_PENTA[idx % 5] + 12 * Math.floor(idx / 5);
    this.tone({ freq: midi(n), type: 'square', dur: 0.09, vol: 0.09, filter: { freq: 3800 } });
    this.tone({ freq: midi(n + 12), type: 'triangle', dur: 0.14, vol: 0.07, delay: 0.03 });
  }

  full() {
    if (this.throttle('full', 600)) return;
    this.tone({ freq: 196, type: 'triangle', dur: 0.15, vol: 0.15 });
    this.tone({ freq: 147, type: 'triangle', dur: 0.2, vol: 0.12, delay: 0.08 });
  }

  deposit(i = 0) {
    if (this.throttle('deposit', 35)) return;
    const n = 64 + A_MINOR_PENTA[i % 5] + 12 * (Math.floor(i / 5) % 3);
    this.tone({ freq: midi(n), type: 'sine', dur: 0.5, vol: 0.14 });
    this.tone({ freq: midi(n) * 2.01, type: 'sine', dur: 0.3, vol: 0.05 });
    this.tone({ freq: midi(n + 7), type: 'triangle', dur: 0.25, vol: 0.05, delay: 0.02 });
  }

  depositDone(count) {
    const base = 60;
    const notes = count >= 15 ? [0, 4, 7, 12, 16] : count >= 10 ? [0, 4, 7, 12] : [0, 7, 12];
    notes.forEach((s, i) => this.tone({ freq: midi(base + s), type: 'triangle', dur: 0.45, vol: 0.1, delay: i * 0.07 }));
  }

  repair() {
    if (this.throttle('repair', 70)) return;
    this.tone({ freq: midi(84 + Math.floor(Math.random() * 3) * 2), type: 'sine', dur: 0.18, vol: 0.07 });
  }

  dash() {
    this.noise({ dur: 0.22, vol: 0.22, freq: 600, endFreq: 3500, q: 1.5 });
    this.tone({ freq: 220, slide: 440, type: 'sawtooth', dur: 0.14, vol: 0.05, filter: { freq: 1800 } });
  }

  dashReady() {
    this.tone({ freq: midi(88), type: 'sine', dur: 0.08, vol: 0.05 });
  }

  stun() {
    this.tone({ freq: 1200, slide: -900, type: 'square', dur: 0.2, vol: 0.09, filter: { freq: 3000 } });
    this.noise({ dur: 0.12, vol: 0.15, freq: 3000, q: 3 });
  }

  damage() {
    this.noise({ dur: 0.35, vol: 0.35, freq: 900, endFreq: 120, q: 0.8, type: 'lowpass' });
    this.tone({ freq: 330, slide: -260, type: 'square', dur: 0.35, vol: 0.15, filter: { freq: 1400 } });
  }

  steal() {
    [0, 1, 2].forEach((i) => this.tone({ freq: midi(76 - i * 5), type: 'square', dur: 0.08, vol: 0.06, delay: i * 0.05, filter: { freq: 2500 } }));
  }

  warning() {
    if (this.throttle('warning', 400)) return;
    this.tone({ freq: 880, type: 'sawtooth', dur: 0.12, vol: 0.07, filter: { freq: 2200 } });
    this.tone({ freq: 660, type: 'sawtooth', dur: 0.14, vol: 0.07, delay: 0.14, filter: { freq: 2200 } });
  }

  corrupt() {
    if (this.throttle('corrupt', 250)) return;
    for (let i = 0; i < 6; i++) {
      this.tone({ freq: 80 + Math.random() * 600, type: 'square', dur: 0.05, vol: 0.05, delay: i * 0.035, filter: { freq: 1500 } });
    }
  }

  hazard() {
    if (this.throttle('hazard', 300)) return;
    this.tone({ freq: 70, slide: -30, type: 'sawtooth', dur: 0.6, vol: 0.18, filter: { freq: 500 } });
    this.noise({ dur: 0.5, vol: 0.15, freq: 300, endFreq: 80, type: 'lowpass' });
  }

  milestone(level) {
    const chord = [0, 4, 7, 11, 14];
    const base = 57 + level * 2;
    chord.forEach((s, i) => {
      this.tone({ freq: midi(base + s), type: 'triangle', dur: 1.6, vol: 0.09, delay: i * 0.09, attack: 0.02 });
      this.tone({ freq: midi(base + s + 12), type: 'sine', dur: 1.2, vol: 0.04, delay: 0.3 + i * 0.09 });
    });
    this.noise({ dur: 1.2, vol: 0.08, freq: 6000, endFreq: 1200, q: 0.5, type: 'highpass' });
  }

  victory() {
    const seq = [60, 64, 67, 72, 67, 72, 76, 79, 84];
    seq.forEach((n, i) => {
      this.tone({ freq: midi(n), type: 'square', dur: 0.22, vol: 0.07, delay: i * 0.12, filter: { freq: 3000 } });
      this.tone({ freq: midi(n - 12), type: 'triangle', dur: 0.3, vol: 0.08, delay: i * 0.12 });
    });
    [60, 64, 67, 72].forEach((n) => this.tone({ freq: midi(n), type: 'triangle', dur: 2.5, vol: 0.07, delay: 1.1, attack: 0.05 }));
  }

  firework() {
    if (this.throttle('firework', 90)) return;
    this.noise({ dur: 0.5, vol: 0.12, freq: 2500, endFreq: 400, type: 'lowpass' });
    this.tone({ freq: midi(84 + Math.floor(Math.random() * 5) * 2), type: 'sine', dur: 0.4, vol: 0.05, delay: 0.05 });
  }

  gameOver() {
    [67, 63, 60, 55, 51].forEach((n, i) => this.tone({ freq: midi(n), type: 'triangle', dur: 0.5, vol: 0.12, delay: i * 0.16 }));
    this.noise({ dur: 1.2, vol: 0.18, freq: 800, endFreq: 60, type: 'lowpass' });
  }

  shatter() {
    this.noise({ dur: 0.6, vol: 0.3, freq: 4000, endFreq: 200, type: 'lowpass' });
    for (let i = 0; i < 8; i++) this.tone({ freq: 400 + Math.random() * 1600, type: 'square', dur: 0.06, vol: 0.04, delay: i * 0.03 });
  }

  click() {
    this.tone({ freq: midi(79), type: 'square', dur: 0.05, vol: 0.06, filter: { freq: 3000 } });
  }

  hover() {
    if (this.throttle('hover', 60)) return;
    this.tone({ freq: midi(91), type: 'sine', dur: 0.04, vol: 0.025 });
  }

  unlockSkin() {
    [72, 76, 79, 84, 88].forEach((n, i) => this.tone({ freq: midi(n), type: 'square', dur: 0.15, vol: 0.06, delay: i * 0.07, filter: { freq: 4000 } }));
  }

  // ---------- adaptive music ----------
  startMusic(mode = 'menu') {
    this.mode = mode;
    if (!this.ctx) return;
    if (this.musicOn) return;
    this.musicOn = true;
    this.step = 0;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  stopMusic() {
    this.musicOn = false;
    clearInterval(this.timer);
    this.timer = null;
  }

  setMode(mode) {
    this.mode = mode;
  }

  setProgress(p, intensity) {
    this.progress = p;
    this.intensity = intensity;
    if (this.ctx) {
      const f = this.mode === 'menu' ? 1400 : 700 + p * 4200;
      this.musicFilter.frequency.setTargetAtTime(f, this.ctx.currentTime, 1.5);
    }
  }

  schedule() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const spb = 60 / 84 / 2; // eighth notes at 84 bpm
    while (this.nextTime < this.ctx.currentTime + 0.12) {
      this.playStep(this.step, this.nextTime, spb);
      this.nextTime += spb;
      this.step++;
    }
  }

  voice(freq, t, dur, type, vol, attack = 0.01, send = false) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.musicGain);
    if (send) g.connect(this.delay);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  playStep(step, t, spb) {
    const bar = Math.floor(step / 8);
    const chord = PROGRESSION[Math.floor(bar / 2) % PROGRESSION.length];
    const inBar = step % 8;
    const lvl = this.mode === 'menu' ? 1 : this.intensity;
    const ending = this.mode === 'victory';

    // Pad: new chord every 2 bars
    if (step % 16 === 0) {
      chord.tones.forEach((n) => {
        const o1 = this.voice(midi(n), t, spb * 16, 'sawtooth', 0.025, 1.2);
        o1.detune.value = -7;
        const o2 = this.voice(midi(n), t, spb * 16, 'sawtooth', 0.025, 1.2);
        o2.detune.value = 7;
      });
    }
    // Bass
    if (inBar === 0 || (lvl >= 2 && inBar === 5)) {
      this.voice(midi(chord.root), t, spb * 3, 'triangle', 0.16, 0.02);
    }
    // Arpeggio
    if (lvl >= 1 || ending) {
      const every = lvl >= 3 || ending ? 1 : 2;
      if (inBar % every === 0) {
        const tones = chord.tones;
        const n = tones[(step / every) % tones.length | 0] + (inBar >= 4 ? 12 : 0);
        this.voice(midi(n), t, spb * 1.6, 'square', 0.018, 0.005, true);
      }
    }
    // Hats
    if (lvl >= 2 && this.mode !== 'menu') {
      if (inBar % 2 === 1) this.noise({ dur: 0.05, vol: 0.035, freq: 8000, type: 'highpass', delay: t - this.ctx.currentTime, dest: this.musicGain });
      if (inBar === 4) this.noise({ dur: 0.18, vol: 0.06, freq: 1800, q: 0.8, delay: t - this.ctx.currentTime, dest: this.musicGain });
    }
    // Kick on beats when tense
    if (lvl >= 3 && this.mode !== 'menu' && inBar % 4 === 0) {
      const c = this.ctx;
      const o = c.createOscillator();
      const g = c.createGain();
      o.frequency.setValueAtTime(140, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.15);
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.connect(g).connect(this.musicGain);
      o.start(t);
      o.stop(t + 0.25);
    }
    // Sparkle bells
    if ((lvl >= 4 || ending) && inBar === 6 && bar % 2 === 0) {
      const n = 84 + A_MINOR_PENTA[Math.floor(Math.random() * 5)];
      this.voice(midi(n), t, 1.2, 'sine', 0.03, 0.005, true);
    }
  }
}

export const audio = new AudioEngine();
