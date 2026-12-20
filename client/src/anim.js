import { cardEl, backEl } from './cards.js';
import { isReduced } from './prefs.js';

const rectOf = (x) => (!x ? null : x.getBoundingClientRect ? x.getBoundingClientRect() : x);
let active = 0; const MAX_FLIGHTS = 16; // hard cap keeps weak phones smooth even during a big penalty draw

// Flies a card (face-up if `card`, else a back) between two elements/rects along a small arc.
// Pure overlay: pointer-events:none, transform/opacity only, removed when finished. Never blocks input.
export function fly({ card = null, from, to, delay = 0, dur = 380 }) {
  if (isReduced() || active >= MAX_FLIGHTS) return;
  const f = rectOf(from); const t = rectOf(to);
  if (!f || !t) return;
  const el = card ? cardEl(card) : backEl();
  el.classList.add('fly');
  document.body.append(el);
  active++;
  const w = el.offsetWidth; const hgt = el.offsetHeight;
  const fx = f.left + f.width / 2 - w / 2; const fy = f.top + f.height / 2 - hgt / 2;
  const dx = t.left + t.width / 2 - w / 2 - fx; const dy = t.top + t.height / 2 - hgt / 2 - fy;
  el.style.left = `${fx}px`; el.style.top = `${fy}px`;
  const rot = (Math.random() - 0.5) * 24;
  const lift = -Math.min(60, Math.hypot(dx, dy) * 0.18); // arc height scales with distance
  const a = el.animate([
    { transform: 'translate(0,0) scale(.8) rotate(0deg)', opacity: 0.25, offset: 0 },
    { transform: `translate(${dx * 0.5}px,${dy * 0.5 + lift}px) scale(1.12) rotate(${rot / 2}deg)`, opacity: 1, offset: 0.55 },
    { transform: `translate(${dx}px,${dy}px) scale(1) rotate(${rot}deg)`, opacity: 1, offset: 1 },
  ], { duration: dur, delay, easing: 'cubic-bezier(.25,.8,.3,1)', fill: 'both' });
  let done = false;
  const finish = () => { if (done) return; done = true; active = Math.max(0, active - 1); el.remove(); };
  a.finished.then(finish, finish);
  setTimeout(finish, dur + delay + 700); // safety net
}

// Re-renders replace the DOM, so a CSS animation that started before a re-render would restart or be cut off.
// This re-applies it with a negative delay so it continues from where it was.
export function continueAnim(el, cls, since, dur) {
  const age = Date.now() - (since || 0);
  if (!el || age >= dur || age < 0) return false;
  el.classList.add(cls); el.style.animationDelay = `${-age}ms`;
  return true;
}

// Light confetti for the winner: ~26 DOM nodes, CSS-only transforms, auto-removed.
export function celebrate() {
  if (isReduced()) return;
  const n = (navigator.hardwareConcurrency || 4) <= 2 ? 14 : 26;
  const box = document.createElement('div'); box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
  const colors = ['var(--red)', 'var(--blue)', 'var(--green)', 'var(--yellow)', '#fff'];
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i');
    p.style.setProperty('--x', `${Math.random() * 100}vw`);
    p.style.setProperty('--dx', `${(Math.random() - 0.5) * 160}px`);
    p.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
    p.style.setProperty('--d', `${1.6 + Math.random() * 1.4}s`);
    p.style.setProperty('--w', `${Math.random() * 0.6}s`);
    p.style.background = colors[i % colors.length];
    box.append(p);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 4000);
}
