// Local settings (guest profile, sound, motion). Stored in localStorage; failures are non-fatal.
const KEY = 'colorclash.prefs.v1';
const defaults = { name: '', avatar: Math.floor(Math.random() * 12), sound: true, reduceMotion: false, music: true, musicVolume: 0.5 };
let prefs = { ...defaults };
try { prefs = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* private mode etc. */ }
export const getPrefs = () => prefs;
export function setPrefs(patch) {
  prefs = { ...prefs, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
}
export const isReduced = () => prefs.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
