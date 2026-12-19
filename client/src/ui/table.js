import { h, avatarEl } from '../util.js';
import { cardEl, backEl } from '../cards.js';
import { isMuted } from '../audio.js';

const COLOR_ORDER = { red: 0, yellow: 1, green: 2, blue: 3 };
const KIND_ORDER = { number: 0, skip: 1, reverse: 2, plus2: 3, wild: 4, plus4: 5 };
const sortHand = (hand) => [...hand].sort((a, b) => (COLOR_ORDER[a.color] ?? 9) - (COLOR_ORDER[b.color] ?? 9) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.value ?? 0) - (b.value ?? 0));
const COLOR_VAR = { red: 'var(--red)', blue: 'var(--blue)', green: 'var(--green)', yellow: 'var(--yellow)' };

export function buildTable(S, A) {
  const g = S.game; const room = S.room;
  const info = (id) => room.players.find((p) => p.id === id) || { name: '?', avatar: 0, connected: false };
  const myTurn = g.turn === S.me && g.winner === null;
  const myList = g.players.find((p) => p.id === S.me);
  const myIdx = g.players.findIndex((p) => p.id === S.me);
  const opps = [...g.players.slice(myIdx + 1), ...g.players.slice(0, myIdx)].filter((p) => p.id !== S.me);
  const prev = S.prevHand; const hand = sortHand(g.myHand);
  S.prevHand = new Set(hand.map((c) => c.id));

  const seat = (p) => {
    const i = info(p.id);
    return h('div', { class: `seat${g.turn === p.id && g.winner === null ? ' turn' : ''}`, dataset: { seat: p.id } },
      (p.uno || p.cards === 1) && h('span', { class: 'uno-tag' }, 'UNO!'),
      !i.connected && h('span', { class: 'off', title: 'Disconnected' }, '⚠ offline'),
      avatarEl(i.avatar, 40), h('span', { class: 'nm' }, i.name),
      h('div', { class: 'fan' }, Array.from({ length: Math.min(p.cards, 6) }, backEl)),
      h('span', { class: 'cnt' }, `${p.cards} card${p.cards === 1 ? '' : 's'}`),
      g.unoVulnerable === p.id && h('button', { class: 'btn small danger', type: 'button', onclick: () => A.catchUno(p.id) }, '🚨 Catch!'));
  };

  const canDraw = myTurn && g.drawnCardId === null;
  const status = g.winner !== null ? '' : myTurn
    ? (g.pending ? `Stack a +2/+4 or draw ${g.pending}` : g.drawnCardId !== null ? 'Play the drawn card or pass' : 'Your turn!')
    : `${info(g.turn).name}’s turn`;

  const handEl = h('div', { class: 'hand', style: { '--n': String(hand.length) }, role: 'group', 'aria-label': 'Your hand',
    onkeydown: (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const cards = [...handEl.querySelectorAll('.card')]; const i = cards.indexOf(document.activeElement);
      const n = cards[Math.max(0, Math.min(cards.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)))]; n?.focus(); e.preventDefault();
    } },
  hand.map((c) => {
    const ok = myTurn && g.playable.includes(c.id);
    const el = cardEl(c, { tag: 'button' });
    el.classList.toggle('playable', ok); el.classList.toggle('dim', myTurn && !ok);
    if (!prev.has(c.id) && prev.size) el.classList.add('enter');
    el.setAttribute('aria-disabled', String(!ok));
    el.onclick = () => A.tryPlay(c, ok);
    return el;
  }));

  const showUno = g.winner === null && g.myHand.length <= 2 && !myList?.uno && g.myHand.length > 0;
  const total = (room.settings.turnSeconds || 0) * 1000;

  const el = h('main', { class: 'table' },
    h('div', {},
      h('div', { class: 'topbar' },
        h('button', { class: 'pill', type: 'button', title: 'Copy room code', onclick: () => A.copyCode() }, `Room ${room.code}`),
        h('span', { class: 'pill' }, `Round ${room.round}`),
        g.deadline && h('span', { class: 'pill timer-num', dataset: { total } }, ''),
        h('span', { class: 'sp' }),
        h('button', { class: 'pill', type: 'button', 'aria-label': 'Toggle sound', onclick: () => A.toggleSound() }, isMuted() ? '🔇' : '🔊'),
        h('button', { class: 'pill', type: 'button', onclick: () => A.confirmLeave() }, 'Leave')),
      g.deadline && h('div', { class: 'timer' }, h('i', { dataset: { total } })),
      h('div', { class: 'opps' }, opps.map(seat))),
    h('div', { class: 'center' },
      h('div', { class: 'pile' },
        h('button', { class: `drawpile${canDraw ? ' can' : ''}`, type: 'button', disabled: !canDraw, 'aria-label': `Draw pile, ${g.drawPileCount} cards`, onclick: () => A.draw() }, backEl(), backEl()),
        h('span', { class: 'lbl' }, `${g.drawPileCount} left`)),
      h('div', { class: 'pile discard' },
        h('div', { class: 'colorring', style: { '--c': COLOR_VAR[g.currentColor] }, 'aria-label': `Current color ${g.currentColor}` }),
        (() => { const t = cardEl(g.topCard); t.classList.add('topcard'); if (S.prevTop !== g.topCard.id) t.classList.add('new'); S.prevTop = g.topCard.id; return t; })(),
        h('span', { class: 'dir', title: 'Direction' }, g.direction === 1 ? '↻' : '↺'),
        g.pending > 0 && h('span', { class: 'pending', 'aria-label': `Penalty ${g.pending}` }, `+${g.pending}`))),
    h('div', { class: 'bottom' },
      h('div', { class: `status${myTurn ? ' me' : ''}` }, status),
      handEl,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', disabled: !canDraw, onclick: () => A.draw() }, g.pending ? `Draw ${g.pending} (D)` : 'Draw (D)'),
        myTurn && g.drawnCardId !== null && h('button', { class: 'btn', type: 'button', onclick: () => A.pass() }, 'Pass (P)'),
        showUno && h('button', { class: 'btn uno', type: 'button', onclick: () => A.uno() }, 'UNO! (U)'))));

  if (room.state === 'results') el.append(buildResults(S, A));
  return el;
}

function buildResults(S, A) {
  const o = S.over; const g = S.game; const room = S.room;
  const name = (id) => room.players.find((p) => p.id === id)?.name ?? o?.results?.find((r) => r.id === id)?.name ?? '?';
  const winner = o?.winner ?? g.winner; const iWon = winner === S.me;
  const rows = o?.results ?? g.players.map((p) => ({ id: p.id, name: name(p.id), cards: p.cards, points: null, wins: room.players.find((x) => x.id === p.id)?.wins ?? 0 }));
  const amHost = room.hostId === S.me;
  return h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'dialog' },
    h('div', { class: 'trophy' }, iWon ? '🏆' : '🎉'),
    h('h2', { style: { textAlign: 'center' } }, iWon ? 'You win!' : `${name(winner)} wins!`),
    h('table', { class: 'res' }, h('thead', {}, h('tr', {}, ['Player', 'Cards left', 'Points', 'Wins'].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.map((r) => h('tr', { class: r.id === winner ? 'win' : '' }, h('td', {}, r.name), h('td', {}, r.cards), h('td', {}, r.points ?? '–'), h('td', {}, r.wins))))),
    amHost
      ? h('button', { class: 'btn primary big', type: 'button', onclick: () => A.rematch() }, '↺ Play again')
      : h('p', { class: 'hint' }, 'Waiting for the host to start another round…'),
    h('button', { class: 'btn', type: 'button', onclick: () => A.leave(true) }, 'Leave room')));
}
