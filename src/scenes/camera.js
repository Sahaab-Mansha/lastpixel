// Screen resolution: the canvas is drawn at the screen's real pixel density
// (capped at 3x) and shown at page size, so pixel art and text stay sharp on
// phones instead of being stretched from a small canvas. Scene sizes
// (this.scale.width/height) are therefore in device pixels.
export const RES = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);

// Camera zoom that keeps a similar amount of the world visible on any screen.
// Phones (short side under 560 page px) get a closer camera: the same 900 px
// view would make the hero and pixels tiny on a small screen, so they see a
// bit less of the world in exchange for a bigger, cosier picture (about 1.15x
// on a phone held sideways, instead of 0.73x).
export function fitZoom(width, height) {
  const w = width / RES;
  const h = height / RES;
  const ref = Math.min(w, h * 1.6);
  const phone = Math.min(w, h) < 560;
  return RES * Math.max(phone ? 0.75 : 0.55, Math.min(2.2, ref / (phone ? 580 : 900)));
}

// Resolution for Phaser text in the world (name tags, floating numbers): the
// camera zooms them by up to about 3.5x on phones.
export const TEXT_RES = Math.max(2, Math.ceil(RES * 1.5));
