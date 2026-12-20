// Bot decision logic. Pure function: it only sees what a human at that seat would see
// (its own hand + public table info via viewFor), so a bot cannot cheat by construction.
import * as R from '../shared/rules.js';

export const BOT_NAMES = ['Robo Rex', 'Pixel', 'Turbo', 'Nova', 'Bolt', 'Echo', 'Gizmo', 'Zap'];

function bestColor(hand, rng) {
  const n = { red: 0, blue: 0, green: 0, yellow: 0 };
  for (const c of hand) if (c.color) n[c.color]++;
  const max = Math.max(...Object.values(n));
  if (max === 0) return R.COLORS[Math.floor(rng() * 4)];
  const top = R.COLORS.filter((c) => n[c] === max);
  return top[Math.floor(rng() * top.length)];
}

export function chooseMove(g, id, rng = Math.random, { forgetUno = 0.12 } = {}) {
  const v = R.viewFor(g, id);
  const hand = v.myHand;
  const options = hand.filter((c) => v.playable.includes(c.id));
  if (options.length === 0) return { action: v.drawnCardId !== null ? 'pass' : 'draw' };

  const me = v.players.findIndex((p) => p.id === id);
  const next = v.players[(me + v.direction + v.players.length) % v.players.length];
  const nextLow = next.cards <= 2;

  const score = (c) => {
    if (v.pending > 0) return (c.kind === 'plus2' ? 2 : 1) + rng() * 0.5; // stack the cheaper card, keep +4 for later
    let s = rng() * 1.5; // a little variety
    if (c.kind === 'wild') s -= 5;
    else if (c.kind === 'plus4') s += nextLow ? 12 : hand.length <= 3 ? -1 : -6;
    else if (c.kind === 'number') s += c.value / 10;
    else s += nextLow ? 10 : 3; // skip / reverse / +2
    return s;
  };
  const pick = options.map((c) => [c, score(c)]).sort((a, b) => b[1] - a[1])[0][0];
  const rest = hand.filter((c) => c.id !== pick.id);
  const wild = pick.kind === 'wild' || pick.kind === 'plus4';
  return {
    action: 'play', cardId: pick.id,
    color: wild ? bestColor(rest, rng) : undefined,
    uno: hand.length === 2 && rng() >= forgetUno, // sometimes "forgets", so humans get a chance to catch it
  };
}
