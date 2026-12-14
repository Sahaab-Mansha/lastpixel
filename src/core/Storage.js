// Persistent settings, statistics and unlocks (localStorage, no backend).

import { DEFAULT_SETUP } from '../config.js';

const KEY = 'the-last-pixel.save.v1';

const DEFAULTS = () => ({
  settings: { muted: false, music: 0.6, sfx: 0.8, shake: true, skin: 'cyan', setup: { ...DEFAULT_SETUP } },
  stats: {
    highScore: 0,
    bestTime: 0,
    totalPixels: 0,
    fastestWin: 0, // seconds, 0 = never won
    bestPercent: 0,
    games: 0,
    wins: 0,
    onlineGames: 0,
    onlineWins: 0,
  },
  unlocked: ['cyan'],
});

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

class SaveStore {
  constructor() {
    this.data = DEFAULTS();
    this.available = true;
    try {
      const raw = window.localStorage.getItem(KEY);
      const parsed = raw ? safeParse(raw) : null;
      if (parsed) {
        const d = DEFAULTS();
        this.data = {
          settings: { ...d.settings, ...(parsed.settings || {}) },
          stats: { ...d.stats, ...(parsed.stats || {}) },
          unlocked: Array.isArray(parsed.unlocked) ? parsed.unlocked : d.unlocked,
        };
        if (!this.data.unlocked.includes('cyan')) this.data.unlocked.push('cyan');
        this.data.settings.setup = { ...DEFAULT_SETUP, ...(this.data.settings.setup || {}) };
      }
    } catch {
      // localStorage may be blocked inside some iframes; keep in-memory data.
      this.available = false;
    }
  }

  get settings() {
    return this.data.settings;
  }

  get stats() {
    return this.data.stats;
  }

  get unlocked() {
    return this.data.unlocked;
  }

  save() {
    if (!this.available) return;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      this.available = false;
    }
  }

  setSetting(key, value) {
    this.data.settings[key] = value;
    this.save();
  }

  unlock(id) {
    if (this.data.unlocked.includes(id)) return false;
    this.data.unlocked.push(id);
    this.save();
    return true;
  }

  isUnlocked(id) {
    return this.data.unlocked.includes(id);
  }
}

export const store = new SaveStore();
