// Android / iOS app integration (Capacitor). In a browser every call here does
// nothing, so the web build behaves exactly as before.
//
//  - Back button: acts like Escape (pause, close a menu); on the main menu a
//    second press within 2 s exits the app.
//  - Fullscreen: hides the status bar.
//  - Haptics: short vibrations on hits, knock-outs and big moments, hooked to
//    the matching sound effects. Turned off with the "Screen shake" setting.

import { Capacitor } from '@capacitor/core';
import { audio } from './Audio.js';
import { store } from './Storage.js';

export const isNativeApp = () => Capacitor.isNativePlatform();

// Sound effect -> vibration
const HAPTICS = {
  damage: ['impact', 'Heavy'],
  steal: ['impact', 'Medium'],
  gameOver: ['impact', 'Heavy'],
  stun: ['impact', 'Light'],
  full: ['impact', 'Light'],
  dash: ['impact', 'Light'],
  milestone: ['notify', 'Success'],
  victory: ['notify', 'Success'],
  unlockSkin: ['notify', 'Success'],
};

export async function initNative({ getState, ui, toast }) {
  if (!isNativeApp()) return;
  document.body.classList.add('native-app');

  const [{ App }, { StatusBar }, { Haptics, ImpactStyle, NotificationType }] = await Promise.all([
    import('@capacitor/app'),
    import('@capacitor/status-bar'),
    import('@capacitor/haptics'),
  ]);

  StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
  StatusBar.hide().catch(() => {});

  // Haptics follow the existing sound effects, so every mode gets them.
  for (const [name, [kind, style]] of Object.entries(HAPTICS)) {
    const play = audio[name].bind(audio);
    audio[name] = (...args) => {
      if (store.settings.shake !== false) {
        const p = kind === 'impact' ? Haptics.impact({ style: ImpactStyle[style] }) : Haptics.notification({ type: NotificationType[style] });
        p.catch(() => {});
      }
      return play(...args);
    };
  }

  // Back button: the same as pressing Escape, except on the main menu.
  let exitArmed = 0;
  App.addListener('backButton', () => {
    if (getState() === 'menu' && ui.current === 'menu') {
      if (Date.now() - exitArmed < 2000) App.exitApp();
      else {
        exitArmed = Date.now();
        toast('Press back again to exit');
      }
      return;
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  // Returning from the background: the status bar can reappear on some phones.
  App.addListener('resume', () => StatusBar.hide().catch(() => {}));
}
