// Unified input: keyboard (WASD / arrows), mouse (hold to move toward the
// cursor, right-click to dash) and touch (virtual joystick + dash button).

import Phaser from 'phaser';

export class InputSystem {
  constructor(scene, touch) {
    this.scene = scene;
    this.touch = touch; // DOM touch controls (ui/TouchControls.js)
    this.keys = scene.input.keyboard.addKeys({
      w: 'W',
      a: 'A',
      s: 'S',
      d: 'D',
      up: 'UP',
      down: 'DOWN',
      left: 'LEFT',
      right: 'RIGHT',
      space: 'SPACE',
      shift: 'SHIFT',
      k: 'K',
    });
    this.move = new Phaser.Math.Vector2();
    this.dashQueued = false;
    this.mouseMove = false;

    scene.input.mouse?.disableContextMenu();
    scene.input.on('pointerdown', (p) => {
      if (p.wasTouch) return;
      if (p.rightButtonDown()) this.dashQueued = true;
      else this.mouseMove = true;
    });
    scene.input.on('pointerup', (p) => {
      if (!p.wasTouch && !p.leftButtonDown()) this.mouseMove = false;
    });
    scene.input.on('gameout', () => {
      this.mouseMove = false;
    });
    const onDash = () => {
      this.dashQueued = true;
    };
    this.keys.space.on('down', onDash);
    this.keys.shift.on('down', onDash);
    this.keys.k.on('down', onDash);
    this.touchDash = onDash;
    touch?.setDashHandler(onDash);
  }

  update(player) {
    const k = this.keys;
    let x = 0;
    let y = 0;
    if (k.a.isDown || k.left.isDown) x -= 1;
    if (k.d.isDown || k.right.isDown) x += 1;
    if (k.w.isDown || k.up.isDown) y -= 1;
    if (k.s.isDown || k.down.isDown) y += 1;
    this.move.set(x, y);

    if (this.touch && this.touch.active) {
      const t = this.touch.vector;
      if (t.x || t.y) this.move.set(t.x, t.y);
    } else if (this.mouseMove && x === 0 && y === 0) {
      const p = this.scene.input.activePointer;
      if (p.isDown) {
        const wp = p.positionToCamera(this.scene.cameras.main);
        const dx = wp.x - player.x;
        const dy = wp.y - player.y;
        const d = Math.hypot(dx, dy);
        if (d > 12) this.move.set(dx / d, dy / d).scale(Math.min(1, d / 60));
      } else this.mouseMove = false;
    }
    if (this.move.lengthSq() > 1) this.move.normalize();
  }

  consumeDash() {
    const d = this.dashQueued;
    this.dashQueued = false;
    return d;
  }

  reset() {
    this.dashQueued = false;
    this.mouseMove = false;
    this.move.set(0, 0);
    Object.values(this.keys).forEach((key) => key.reset());
  }

  destroy() {
    this.touch?.setDashHandler(null);
    Object.values(this.keys).forEach((key) => key.removeAllListeners());
    // Release the captured keys so DOM text fields (lobby name / room code) work.
    this.scene.input.keyboard.removeAllKeys(true, true);
  }
}
