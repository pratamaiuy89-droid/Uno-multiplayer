import { h } from './util.js';
const SYM = { skip: '⊘', reverse: '⇄', plus2: '+2', plus4: '+4', wild: '★' };
const SHAPE = { red: '▲', blue: '●', green: '■', yellow: '◆' };
const symOf = (c) => (c.kind === 'number' ? String(c.value) : SYM[c.kind]);
export const COLOR_NAMES = { red: 'Red', blue: 'Blue', green: 'Green', yellow: 'Yellow' };

export function label(c) {
  const name = { number: String(c.value), skip: 'Skip', reverse: 'Reverse', plus2: 'Draw two', wild: 'Wild', plus4: 'Wild draw four' }[c.kind];
  return c.color ? `${COLOR_NAMES[c.color]} ${name}` : name;
}

export function cardEl(c, { tag = 'div' } = {}) {
  const s = symOf(c);
  return h(tag, { class: `card c-${c.color || 'wild'} k-${c.kind}`, dataset: { id: c.id }, 'aria-label': label(c), type: tag === 'button' ? 'button' : null },
    h('span', { class: 'corner tl', 'aria-hidden': 'true' }, s),
    h('span', { class: 'emblem', 'aria-hidden': 'true' }, s),
    h('span', { class: 'corner br', 'aria-hidden': 'true' }, s),
    c.color && h('span', { class: 'shape', 'aria-hidden': 'true' }, SHAPE[c.color]));
}
export const backEl = () => h('div', { class: 'card back', 'aria-hidden': 'true' }, h('span', { class: 'logo' }, 'CC'));
