// Skin unlocks and record keeping across runs.

import { SKINS } from '../config.js';
import { store } from '../core/Storage.js';

const CHECKS = {
  collect300: (run, stats) => stats.totalPixels >= 300,
  half: (run, stats) => run.bestPercent >= 0.5 || stats.bestPercent >= 0.5,
  survive240: (run, stats) => run.time >= 240 || stats.bestTime >= 240,
  score15k: (run, stats) => run.score >= 15000 || stats.highScore >= 15000,
  win: (run, stats) => run.won || stats.wins > 0,
  games5: (run, stats) => stats.games >= 5,
  collect1000: (run, stats) => stats.totalPixels >= 1000,
  survive420: (run, stats) => run.time >= 420 || stats.bestTime >= 420,
  score30k: (run, stats) => run.score >= 30000 || stats.highScore >= 30000,
  online3: (run, stats) => (stats.onlineGames || 0) >= 3,
  onlineWin: (run, stats) => (stats.onlineWins || 0) > 0,
};

// Returns the skins newly unlocked by the current run state.
export function checkUnlocks(run) {
  const unlocked = [];
  for (const skin of SKINS) {
    if (!skin.unlock || store.isUnlocked(skin.id)) continue;
    const fn = CHECKS[skin.unlock];
    if (fn && fn(run, store.stats)) {
      store.unlock(skin.id);
      unlocked.push(skin);
    }
  }
  return unlocked;
}

// Merge a finished (or ongoing) run into persistent records.
export function recordRun(run, final) {
  const s = store.stats;
  const records = {
    highScore: run.score > s.highScore,
    bestTime: run.time > s.bestTime,
    fastestWin: run.won && (s.fastestWin === 0 || run.time < s.fastestWin),
  };
  s.highScore = Math.max(s.highScore, run.score);
  s.bestTime = Math.max(s.bestTime, run.time);
  s.bestPercent = Math.max(s.bestPercent, run.bestPercent);
  if (records.fastestWin) s.fastestWin = run.time;
  if (final) {
    s.games++;
    if (run.won) s.wins++;
  }
  store.save();
  return records;
}

// An online match finished (Team Up or Rival). Returns newly unlocked skins.
export function recordOnline({ pixels = 0, won = false }) {
  const s = store.stats;
  s.totalPixels += pixels;
  s.onlineGames = (s.onlineGames || 0) + 1;
  if (won) s.onlineWins = (s.onlineWins || 0) + 1;
  const unlocked = checkUnlocks({ score: 0, time: 0, bestPercent: 0, won: false });
  store.save();
  return unlocked;
}

export function addPixelsCollected(n) {
  store.stats.totalPixels += n;
}
