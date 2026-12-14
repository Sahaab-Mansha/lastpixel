// Per-run game state: score and counters for the summary screen.

export class RunState {
  constructor() {
    this.score = 0;
    this.time = 0;
    this.collected = 0;
    this.deposited = 0;
    this.repaired = 0;
    this.stuns = 0;
    this.lost = 0; // pixels stolen
    this.bestPercent = 0;
    this.won = false;
    this.hitsTaken = 0;
  }

  addScore(n) {
    this.score += Math.round(n);
  }

  summary(extra = {}) {
    return {
      score: this.score,
      time: this.time,
      collected: this.collected,
      deposited: this.deposited,
      repaired: this.repaired,
      stuns: this.stuns,
      percent: this.bestPercent,
      won: this.won,
      ...extra,
    };
  }
}
