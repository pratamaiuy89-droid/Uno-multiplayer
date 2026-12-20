// Original generative background music (WebAudio). No samples, no external files, no third-party material:
// every note is synthesised from the chord/melody rules below, so it is safe to ship and costs ~0 KB.
// Style: relaxed, cheerful C-major loop (~92 BPM) with a soft pad, bass, gentle plucks and sparse bell notes.
import { audioCtx } from './audio.js';

const BPM = 92; const BEAT = 60 / BPM; const STEP = BEAT / 2; // eighth notes
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
const CHORDS = { C: [48, 52, 55], Am: [45, 48, 52], F: [41, 45, 48], G: [43, 47, 50], Em: [40, 43, 47] };
const PROGS = [['C', 'Am', 'F', 'G'], ['C', 'G', 'Am', 'F'], ['F', 'C', 'G', 'Am'], ['C', 'Em', 'F', 'G']];
const PENTA = [72, 74, 76, 79, 81, 84, 86]; // C major pentatonic: always consonant over these chords
const ARP = [0, 1, 2, 1, 3, 2, 1, 2];

const st = { enabled: true, volume: 0.5, active: false, external: false };
let g = null; let timer = null; let stopTimer = null; let running = false;
let nextT = 0; let step = 0; let bar = 0; let melIdx = 2; let notes = 0;
const level = () => 0.5 * Math.pow(st.volume, 1.7); // gentle curve; max stays well below SFX loudness

function graph(ctx) {
  if (g) return g;
  const master = ctx.createGain(); master.gain.value = 0;
  const bus = ctx.createGain(); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600; lp.Q.value = 0.4;
  const delay = ctx.createDelay(1); delay.delayTime.value = STEP * 3; // dotted-eighth echo for a touch of space
  const fb = ctx.createGain(); fb.gain.value = 0.28; const wet = ctx.createGain(); wet.gain.value = 0.3;
  const dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 1800;
  bus.connect(lp); lp.connect(master); lp.connect(delay); delay.connect(dlp); dlp.connect(fb); fb.connect(delay); dlp.connect(wet); wet.connect(master);
  master.connect(ctx.destination);
  g = { master, bus }; return g;
}

function voice(ctx, freq, t, dur, { type = 'sine', gain = 0.05, attack = 0.01, release = 0.2 } = {}) {
  const o = ctx.createOscillator(); const v = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(gain, t + attack);
  v.gain.setTargetAtTime(0, t + Math.max(attack, dur - release), release / 3);
  o.connect(v); v.connect(g.bus); o.start(t); o.stop(t + dur + release); notes++;
}

function scheduleStep(ctx, t) {
  const chord = CHORDS[PROGS[Math.floor(bar / 4) % PROGS.length][bar % 4]];
  if (step === 0) { // pad: the whole bar
    for (const m of chord) voice(ctx, mtof(m + 12), t, STEP * 8, { type: 'triangle', gain: 0.02, attack: 0.5, release: 0.9 });
  }
  if (step === 0 || step === 4) voice(ctx, mtof(chord[0] - 12), t, BEAT * 1.8, { gain: 0.11, attack: 0.02, release: 0.4 }); // bass
  if (Math.random() > 0.15) { // arpeggio pluck
    const tones = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[0] + 24];
    voice(ctx, mtof(tones[ARP[step]]), t, STEP * 1.6, { type: 'triangle', gain: step % 2 ? 0.02 : 0.028, release: 0.25 });
  }
  if ((step === 0 || step === 3 || step === 6) && Math.random() < 0.5) { // sparse bell melody, small random walk
    melIdx = Math.max(0, Math.min(PENTA.length - 1, melIdx + Math.floor(Math.random() * 5) - 2));
    const f = mtof(PENTA[melIdx]);
    voice(ctx, f, t, BEAT * 1.2, { gain: 0.03, release: 0.6 });
    voice(ctx, f * 2, t, BEAT * 0.8, { gain: 0.008, release: 0.4 });
  }
}

function tick() {
  const ctx = audioCtx(); if (!ctx || !running) return;
  while (nextT < ctx.currentTime + 0.35) { // look-ahead scheduling keeps timing steady even if the UI is busy
    scheduleStep(ctx, nextT); nextT += STEP;
    if (++step === 8) { step = 0; bar++; }
  }
}

function start() {
  const ctx = audioCtx(); if (!ctx) return;
  clearTimeout(stopTimer); graph(ctx);
  if (!running) { running = true; nextT = ctx.currentTime + 0.15; step = 0; bar = 0; timer = setInterval(tick, 100); tick(); }
  g.master.gain.cancelScheduledValues(ctx.currentTime);
  g.master.gain.setTargetAtTime(level(), ctx.currentTime, 0.5); // fade in
}
function stop() {
  if (!running) return; running = false;
  const ctx = audioCtx();
  if (ctx && g) { g.master.gain.cancelScheduledValues(ctx.currentTime); g.master.gain.setTargetAtTime(0, ctx.currentTime, 0.15); }
  clearInterval(timer); timer = null; // no more notes scheduled; the tail fades out
}

function sync() {
  const want = st.enabled && st.active && !st.external && st.volume > 0;
  if (want) start(); else stop();
}
export function init({ enabled, volume }) { st.enabled = !!enabled; st.volume = Math.min(1, Math.max(0, volume)); sync(); }
export const setEnabled = (b) => { st.enabled = !!b; sync(); };
export const setActive = (b) => { if (st.active !== !!b) { st.active = !!b; sync(); } };         // true while the player is in a room
export const setExternalMute = (b) => { if (st.external !== !!b) { st.external = !!b; sync(); } }; // CrazyGames mute / ads
export function setVolume(v) {
  st.volume = Math.min(1, Math.max(0, v)); sync();
  const ctx = audioCtx(); if (running && g && ctx) g.master.gain.setTargetAtTime(level(), ctx.currentTime, 0.05);
}
export const isRunning = () => running;
export const debug = () => ({ running, notes, volume: st.volume, gain: g ? g.master.gain.value : 0, state: audioCtx()?.state });

// Save battery/CPU: pause audio entirely while the tab is hidden.
document.addEventListener('visibilitychange', () => {
  const ctx = audioCtx(); if (!ctx) return;
  if (document.hidden) { if (running) ctx.suspend().catch(() => {}); } else ctx.resume().catch(() => {});
});
