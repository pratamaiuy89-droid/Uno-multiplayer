// CrazyGames SDK v3 wrapper. Every call is guarded: the game is fully playable without the SDK
// (other sites, local dev, slow/blocked init). API names verified against docs.crazygames.com/sdk/game/.
let sdk = null;
let gameplay = false;
const readyCbs = [];
const state = { disableChat: false, muteAudio: false };
const settingsCbs = [];

const guard = (fn) => { try { return fn(); } catch (e) { console.warn('[CG]', e?.message || e); return undefined; } };

export async function init() {
  const s = window.CrazyGames?.SDK;
  if (!s) return false;
  try {
    await Promise.race([s.init(), new Promise((_, rej) => setTimeout(() => rej(new Error('SDK init timeout')), 6000))]);
    if (s.environment === 'disabled') return false; // not on CrazyGames/localhost: every call would throw
    sdk = s;
    const apply = (st = {}) => { state.disableChat = !!st.disableChat; state.muteAudio = !!st.muteAudio; settingsCbs.forEach((f) => f({ ...state })); };
    guard(() => apply(sdk.game.settings));
    guard(() => sdk.game.addSettingsChangeListener(apply));
    readyCbs.splice(0).forEach((f) => guard(f));
    return true;
  } catch (e) { console.warn('[CG] init failed, continuing without SDK:', e?.message); return false; }
}
export const active = () => !!sdk;
export const onReady = (f) => (sdk ? guard(f) : readyCbs.push(f));
export const onSettings = (f) => { settingsCbs.push(f); f({ ...state }); };
export const settings = () => ({ ...state });

export const loadingStart = () => sdk && guard(() => sdk.game.loadingStart());
export const loadingStop = () => sdk && guard(() => sdk.game.loadingStop());
export function gameplayStart() { if (sdk && !gameplay) { gameplay = true; guard(() => sdk.game.gameplayStart()); } }
export function gameplayStop() { if (sdk && gameplay) { gameplay = false; guard(() => sdk.game.gameplayStop()); } }

// Invites / room data
export const inviteLink = (code) => (sdk ? guard(() => sdk.game.inviteLink({ roomId: code })) : null);
export const inviteRoom = () => (sdk ? guard(() => sdk.game.getInviteParam('roomId')) : null);
export const isInstantMultiplayer = () => !!(sdk && guard(() => sdk.game.isInstantMultiplayer));
let roomTimer = null; let pendingRoom = null;
export function updateRoom(room) { // coalesced: the SDK throttles room updates
  if (!sdk) return;
  pendingRoom = { ...(pendingRoom || {}), ...room };
  if (roomTimer) return;
  roomTimer = setTimeout(() => { roomTimer = null; const r = pendingRoom; pendingRoom = null; guard(() => sdk.game.updateRoom(r)); }, 300);
}
export function leftRoom() { pendingRoom = null; if (sdk) guard(() => sdk.game.leftRoom()); }
export function onJoinRequest(cb) {
  onReady(() => guard(() => sdk.game.addJoinRoomListener((params) => {
    const code = params?.roomId ?? params?.inviteParams?.roomId ?? params?.room;
    if (code) cb(String(code));
  })));
}

// Midgame ad between rounds. Resolves when finished, or immediately if there is nothing to show.
export function midgameAd({ onStart, onEnd } = {}) {
  if (!sdk) return Promise.resolve(false);
  return new Promise((resolve) => {
    let ended = false;
    const end = (v) => { if (ended) return; ended = true; onEnd?.(); resolve(v); };
    gameplayStop(); // ads only at breaks; the caller restarts gameplay when play resumes
    try {
      sdk.ad.requestAd('midgame', { adStarted: () => onStart?.(), adFinished: () => end(true), adError: () => end(false) });
    } catch (e) { console.warn('[CG] requestAd failed', e?.message); end(false); }
    setTimeout(() => end(false), 90_000); // never hang the UI
  });
}
