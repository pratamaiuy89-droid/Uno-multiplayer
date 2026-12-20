import { cardEl, backEl } from './cards.js';
import { isReduced } from './prefs.js';

const rectOf = (x) => (!x ? null : x.getBoundingClientRect ? x.getBoundingClientRect() : x);

// Flies a card (face-up if `card`, else a back) between two elements/rects.
export function fly({ card = null, from, to, delay = 0, dur = 380 }) {
  if (isReduced()) return;
  const f = rectOf(from); const t = rectOf(to);
  if (!f || !t) return;
  const el = card ? cardEl(card) : backEl();
  el.classList.add('fly');
  document.body.append(el);
  const w = el.offsetWidth; const hgt = el.offsetHeight;
  const fx = f.left + f.width / 2 - w / 2; const fy = f.top + f.height / 2 - hgt / 2;
  const dx = t.left + t.width / 2 - w / 2 - fx; const dy = t.top + t.height / 2 - hgt / 2 - fy;
  el.style.left = `${fx}px`; el.style.top = `${fy}px`;
  const rot = (Math.random() - 0.5) * 24;
  const a = el.animate([
    { transform: 'translate(0,0) scale(.8) rotate(0deg)', opacity: 0.2 },
    { transform: `translate(${dx}px,${dy}px) scale(1) rotate(${rot}deg)`, opacity: 1 },
  ], { duration: dur, delay, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' });
  const done = () => el.remove();
  a.finished.then(done, done);
  setTimeout(done, dur + delay + 600); // safety net
}
