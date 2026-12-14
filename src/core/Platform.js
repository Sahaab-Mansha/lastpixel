// Thin wrapper around the CrazyGames HTML5 SDK (v3).
// The SDK script is optional: when it is not on the page (local play, other
// hosts) every call is a silent no-op. Only documented SDK calls are used:
//   SDK.init(), SDK.game.loadingStart/loadingStop(),
//   SDK.game.gameplayStart/gameplayStop(), SDK.game.happytime()

const sdk = () => (typeof window !== 'undefined' && window.CrazyGames && window.CrazyGames.SDK) || null;

let ready = false;
let inGameplay = false;

function call(fn) {
  if (!ready) return;
  try {
    fn(sdk());
  } catch (err) {
    console.warn('[platform] SDK call failed', err);
  }
}

export const Platform = {
  async init() {
    const s = sdk();
    if (!s) return false;
    try {
      await s.init();
      ready = true;
    } catch (err) {
      console.warn('[platform] SDK init failed', err);
    }
    return ready;
  },
  get ready() {
    return ready;
  },
  loadingStart() {
    call((s) => s.game.loadingStart());
  },
  loadingStop() {
    call((s) => s.game.loadingStop());
  },
  gameplayStart() {
    if (inGameplay) return;
    inGameplay = true;
    call((s) => s.game.gameplayStart());
  },
  gameplayStop() {
    if (!inGameplay) return;
    inGameplay = false;
    call((s) => s.game.gameplayStop());
  },
  happytime() {
    call((s) => s.game.happytime());
  },
};
