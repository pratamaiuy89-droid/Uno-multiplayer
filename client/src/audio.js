// Procedural sound effects (WebAudio): zero audio files to download.
let ctx = null; let muted = false; let external = false;
const ac = () => {
  if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ctx = new C(); }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
};
addEventListener('pointerdown', () => ac(), { once: true });
addEventListener('keydown', () => ac(), { once: true });

function tone(c, f, at, dur, { type = 'sine', vol = 0.14, to = null } = {}) {
  const o = c.createOscillator(); const g = c.createGain(); const t = c.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
}
const SFX = {
  play: (c) => { tone(c, 420, 0, 0.09, { type: 'triangle', to: 220 }); tone(c, 660, 0.05, 0.09, { type: 'triangle' }); },
  draw: (c) => { tone(c, 300, 0, 0.07, { type: 'square', vol: 0.06, to: 180 }); tone(c, 360, 0.06, 0.07, { type: 'square', vol: 0.06, to: 200 }); },
  plus: (c) => { [440, 370, 311, 247].forEach((f, i) => tone(c, f, i * 0.07, 0.12, { type: 'sawtooth', vol: 0.09 })); },
  uno: (c) => { [523, 659, 784, 1047].forEach((f, i) => tone(c, f, i * 0.07, 0.14, { type: 'square', vol: 0.09 })); },
  win: (c) => { [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(c, f, i * 0.11, 0.2, { type: 'triangle', vol: 0.16 })); },
  chat: (c) => { tone(c, 880, 0, 0.06, { vol: 0.1 }); tone(c, 1175, 0.07, 0.08, { vol: 0.1 }); },
  turn: (c) => { tone(c, 740, 0, 0.12, { type: 'sine', vol: 0.1 }); },
  error: (c) => { tone(c, 160, 0, 0.14, { type: 'square', vol: 0.08 }); },
};
export const audioCtx = ac; // shared with music.js
export const play = (name) => { if (muted || external) return; const c = ac(); if (c) SFX[name]?.(c); };
export const setMuted = (b) => { muted = !!b; };
export const isMuted = () => muted;
export const setExternalMute = (b) => { external = !!b; }; // CrazyGames site mute / ads
