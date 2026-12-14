// Mobile controls: a floating joystick on the left side of the screen and a
// dash button on the right. Built with DOM pointer events.

export class TouchControls {
  constructor() {
    this.root = document.getElementById('touch');
    this.base = document.getElementById('stick-base');
    this.knob = document.getElementById('stick-knob');
    this.dashBtn = document.getElementById('touch-dash');
    this.vector = { x: 0, y: 0 };
    this.pointerId = null;
    this.origin = { x: 0, y: 0 };
    this.enabled = false; // shown during gameplay on touch devices
    this.dashHandler = null;
    this.radius = 52;

    this.root.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (e) => this.onMove(e), { passive: true });
    window.addEventListener('pointerup', (e) => this.onUp(e));
    window.addEventListener('pointercancel', (e) => this.onUp(e));
    this.dashBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dashBtn.classList.add('pressed');
      if (this.dashHandler) this.dashHandler();
    });
    this.dashBtn.addEventListener('pointerup', () => this.dashBtn.classList.remove('pressed'));
    this.dashBtn.addEventListener('pointerleave', () => this.dashBtn.classList.remove('pressed'));
  }

  static isTouchDevice() {
    return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  }

  get active() {
    return this.enabled;
  }

  setDashHandler(fn) {
    this.dashHandler = fn;
  }

  show(on) {
    this.enabled = on;
    this.root.classList.toggle('hidden', !on);
    document.body.classList.toggle('touch', on);
    if (!on) this.release();
  }

  setDashCharge(p) {
    const deg = Math.round(p * 360);
    this.dashBtn.style.background = `conic-gradient(rgba(62,246,255,0.38) ${deg}deg, rgba(62,246,255,0.08) 0)`;
    this.dashBtn.style.opacity = p >= 1 ? '1' : '0.7';
  }

  onDown(e) {
    if (e.target === this.dashBtn || this.pointerId !== null) return;
    // Right portion of the screen acts as an extra dash area
    if (e.clientX > window.innerWidth * 0.6) {
      if (this.dashHandler) this.dashHandler();
      return;
    }
    e.preventDefault();
    this.pointerId = e.pointerId;
    this.origin.x = e.clientX;
    this.origin.y = e.clientY;
    this.base.style.left = `${e.clientX}px`;
    this.base.style.top = `${e.clientY}px`;
    this.base.classList.remove('hidden');
    this.setKnob(0, 0);
  }

  onMove(e) {
    if (e.pointerId !== this.pointerId) return;
    let dx = e.clientX - this.origin.x;
    let dy = e.clientY - this.origin.y;
    const d = Math.hypot(dx, dy);
    if (d > this.radius) {
      dx = (dx / d) * this.radius;
      dy = (dy / d) * this.radius;
    }
    this.setKnob(dx, dy);
    const mag = Math.min(1, d / this.radius);
    const dead = 0.15;
    if (mag < dead) {
      this.vector.x = 0;
      this.vector.y = 0;
    } else {
      const k = (mag - dead) / (1 - dead) / (d || 1);
      this.vector.x = (e.clientX - this.origin.x) * k;
      this.vector.y = (e.clientY - this.origin.y) * k;
    }
  }

  onUp(e) {
    if (e.pointerId !== this.pointerId) return;
    this.release();
  }

  release() {
    this.pointerId = null;
    this.vector.x = 0;
    this.vector.y = 0;
    this.base.classList.add('hidden');
  }

  setKnob(x, y) {
    this.knob.style.transform = `translate(${x}px, ${y}px)`;
  }
}
