// The Chaser: hunts the player, steals carried pixels, can be stunned by a dash.

import { Enemy } from './Enemy.js';
import { COLORS, DEPTH } from '../../config.js';
import { roamSpot } from '../../net/sim/shared.js';

export class Chaser extends Enemy {
  constructor(scene, x, y) {
    super(scene, x, y, { kind: 'chaser', texture: 'chaser', color: COLORS.red, radius: 10, speed: 106 });
    this.stolen = [];
    this.retreat = 0;
    this.orbit = [];
    this.chaseTime = 0;
    this.rest = 0;
  }

  get resting() {
    return this.rest > 0;
  }

  think(dt, ctx) {
    const p = ctx.player;
    const speed = this.speed(ctx);
    if (this.rest > 0) {
      // Out of breath after a long chase: drift slowly, giving the player an opening
      this.rest -= dt;
      this.steer(this.vel.x || 1, this.vel.y, speed * 0.25, 3, dt);
    } else if (this.retreat > 0) {
      this.retreat -= dt;
      this.steer(this.x - p.x, this.y - p.y, speed * 0.9, 5, dt);
    } else if (p.safe && p.alive) {
      // The player is hiding at home: don't camp outside the door, wander
      // off across the map until they come out again
      this.wanderAwayFrom(ctx.core, ctx, speed, dt);
    } else if (p.invuln > 0 || !p.alive) {
      // Keep a respectful distance while the player recovers
      const dx = this.x - p.x;
      const dy = this.y - p.y;
      if (Math.hypot(dx, dy) < 150) this.steer(dx, dy, speed * 0.6, 4, dt);
      else this.steer(-dy + dx * 0.15, dx + dy * 0.15, speed * 0.4, 2, dt);
    } else {
      // Aim slightly ahead of where the player is going
      const tx = p.x + p.vel.x * 0.35;
      const ty = p.y + p.vel.y * 0.35;
      const accel = 3.2 + ctx.difficulty.level * 0.4;
      this.steer(tx - this.x, ty - this.y, speed, accel, dt);
      this.chaseTime += dt;
      if (this.chaseTime > 7 + Math.random() * 2) {
        this.chaseTime = 0;
        this.rest = 1.8;
      }
    }
    if (!(p.safe && p.alive)) this.roam = this.roamFrom = null;
    this.separate(ctx.enemies, 46);
    this.avoidObstacles(dt);
  }

  // Head for an open spot well away from `home` (on this side of it), picking
  // a new one on arrival or every 6 s.
  wanderAwayFrom(home, ctx, speed, dt) {
    // Stuck (wedged between the home's edge and a wall or tree): less than
    // 20 px of progress in a second means try another direction
    this.roamCheckT = (this.roamCheckT ?? 1) - dt;
    let stuck = false;
    if (this.roamCheckT <= 0) {
      stuck = this.roamFrom && Math.hypot(this.x - this.roamFrom.x, this.y - this.roamFrom.y) < 20;
      this.roamFrom = { x: this.x, y: this.y };
      this.roamCheckT = 1;
    }
    if (stuck || !this.roam || this.roamT <= 0 || Math.hypot(this.roam.x - this.x, this.roam.y - this.y) < 30) {
      this.roam = roamSpot(this.x, this.y, home, ctx.map, ctx.worldW, ctx.worldH, stuck);
      this.roamT = 6;
    }
    this.roamT -= dt;
    if (this.roam) this.steer(this.roam.x - this.x, this.roam.y - this.y, speed * 0.6, 3, dt);
  }

  // Grab pixels from the player. Returns the stolen colours.
  steal(player, max = 5) {
    const n = Math.min(max, player.carried.length);
    const taken = player.carried.splice(player.carried.length - n, n);
    this.stolen.push(...taken);
    this.retreat = 1.6;
    this.chaseTime = 0;
    this.syncOrbit();
    return taken;
  }

  dropStolen() {
    const list = this.stolen;
    this.stolen = [];
    this.syncOrbit();
    return list;
  }

  syncOrbit() {
    while (this.orbit.length < this.stolen.length) {
      this.orbit.push(this.scene.add.image(this.x, this.y, 'px').setScale(0.6).setDepth(DEPTH.trail));
    }
    while (this.orbit.length > this.stolen.length) this.orbit.pop().destroy();
    this.orbit.forEach((o, i) => o.setTint(this.stolen[i]));
  }

  render(dt) {
    super.render(dt);
    if (this.rest > 0 && !this.stunned) this.glow.setAlpha(0.15);
    if (this.rest > 0) this.view.y += Math.sin(this.time * 4) * 1.5;
    const n = this.orbit.length;
    this.orbit.forEach((o, i) => {
      const a = this.time * 3 + (i / n) * Math.PI * 2;
      o.setPosition(this.x + Math.cos(a) * 20, this.y - 4 + Math.sin(a) * 10);
    });
  }

  destroy() {
    this.orbit.forEach((o) => o.destroy());
    this.orbit = [];
    super.destroy();
  }
}
