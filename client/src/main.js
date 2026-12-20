import { h, toast, modal, copyText } from './util.js';
import * as audio from './audio.js';
import * as net from './net.js';
import * as cg from './cg.js';
import * as music from './music.js';
import { fly, celebrate } from './anim.js';
import { getPrefs, setPrefs } from './prefs.js';
import { COLOR_NAMES } from './cards.js';
import { buildMenu } from './ui/menu.js';
import { buildLobby } from './ui/lobby.js';
import { buildTable } from './ui/table.js';
import { createChat } from './ui/chat.js';

const S = { me: null, room: null, game: null, over: null, chat: [], unread: 0, chatOpen: false, offset: 0, deadline: null, prevHand: new Set(), chatDisabled: false, conn: 'connecting' };
const app = document.getElementById('app');
let chat; let screenKey = null; let inviteDone = false;

const ERR = {
  ROOM_NOT_FOUND: 'Room not found – check the code.', ROOM_FULL: 'That room is full.', GAME_IN_PROGRESS: 'That game has already started.',
  ALREADY_IN_ROOM: 'You are already in a room.', OFFLINE: 'Not connected to the server.', TIMEOUT: 'The server did not answer. Try again.',
  NOT_YOUR_TURN: 'It is not your turn.', ILLEGAL_CARD: 'You cannot play that card.', HOST_ONLY: 'Only the host can do that.',
  NEED_MORE_PLAYERS: 'Add a bot or invite a friend first.', PUBLIC_ROOM: 'Bots are only for private rooms.', NOT_ALL_READY: 'Not everyone is ready yet.', FLOOD: 'Too many actions – slow down.',
};
const errText = (e) => ERR[e] || 'Something went wrong. Please try again.';

// ---------------------------------------------------------------- rendering
const keyFor = () => (!S.room ? 'menu' : S.room.state === 'lobby' || !S.game ? 'lobby' : 'table');
function render() {
  const k = keyFor(); const changed = k !== screenKey;
  let el = null;
  if (k === 'menu') { if (changed) el = buildMenu(S, A); }
  else el = k === 'lobby' ? buildLobby(S, A) : buildTable(S, A);
  if (el) { if (changed) el.classList.add('screen-enter'); app.replaceChildren(el); } // fade/slide only when the screen actually changes
  music.setActive(!!S.room); // music plays while in a room (lobby, match, results)
  if (S.justDealt) { S.justDealt = false; requestAnimationFrame(dealFlights); }
  if (k === 'table' && S.room.state === 'playing') cg.gameplayStart(); else cg.gameplayStop();
  screenKey = k;
  chat?.sync();
}
// Dealing: card backs fly from the draw pile to every seat and to your hand (max 5 per player, purely visual).
function dealFlights() {
  const pile = document.querySelector('.drawpile'); if (!pile || !S.game) return;
  const targets = [...document.querySelectorAll('[data-seat]'), document.querySelector('.hand')].filter(Boolean);
  const n = Math.min(5, S.game.myHand.length); let k = 0;
  for (let i = 0; i < n; i++) for (const t of targets) fly({ from: pile, to: t, delay: k++ * 40, dur: 320 });
}
const setExternal = (b) => { audio.setExternalMute(b); music.setExternalMute(b); };
const info = (id) => S.room?.players.find((p) => p.id === id);
const nameOf = (id) => info(id)?.name ?? 'Someone';

// ---------------------------------------------------------------- actions
const A = {
  async ensureProfile() {
    const p = getPrefs(); const name = (p.name || '').trim() || `Guest${Math.floor(Math.random() * 9000 + 1000)}`;
    if (!p.name?.trim()) setPrefs({ name });
    return net.request('profile:set', { name, avatar: p.avatar });
  },
  async run(event, data, okMsg) {
    const r = await net.request(event, data);
    if (!r.ok) { toast(errText(r.error)); audio.play('error'); } else if (okMsg) toast(okMsg);
    return r;
  },
  async createRoom() { await A.ensureProfile(); return A.run('room:create', { name: getPrefs().name, avatar: getPrefs().avatar }); },
  async join(raw) {
    const code = String(raw || '').trim().toUpperCase();
    if (code.length !== 5) { toast('Room codes have 5 characters.'); return { ok: false }; }
    await A.ensureProfile(); return A.run('room:join', { code });
  },
  async solo() { await A.ensureProfile(); return A.run('room:create', { solo: true, name: getPrefs().name, avatar: getPrefs().avatar }); },
  addBot: () => A.run('room:addBot'),
  async findMatch() { await A.ensureProfile(); return A.run('match:find'); },
  async leave(withAd = false) {
    if (withAd) await cg.midgameAd({ onStart: () => setExternal(true), onEnd: () => setExternal(cg.settings().muteAudio) });
    return A.run('room:leave');
  },
  confirmLeave() { modal('Leave this game?', h('p', {}, 'You will lose your seat in this round.'), [{ label: 'Stay' }, { label: 'Leave', cls: 'danger', onClick: () => A.leave() }]); },
  ready: (ready) => A.run('room:ready', { ready }),
  setSettings: (patch) => A.run('room:settings', patch),
  start: () => A.run('room:start'),
  kick: (playerId) => A.run('room:kick', { playerId }),
  async rematch() {
    await cg.midgameAd({ onStart: () => setExternal(true), onEnd: () => setExternal(cg.settings().muteAudio) });
    return A.run('room:rematch');
  },
  tryPlay(card, ok) {
    const g = S.game;
    if (!g || g.turn !== S.me) { toast('Not your turn yet.'); audio.play('error'); return; }
    if (!ok) { toast(g.pending ? 'Stack a +2/+4, or draw the penalty.' : g.drawnCardId !== null ? 'Only the card you drew can be played.' : 'That card does not match.'); audio.play('error'); return; }
    if (card.kind === 'wild' || card.kind === 'plus4') A.pickColor((color) => A.run('game:play', { cardId: card.id, color }));
    else A.run('game:play', { cardId: card.id });
  },
  pickColor(done) {
    const keys = { r: 'red', b: 'blue', g: 'green', y: 'yellow', 1: 'red', 2: 'blue', 3: 'green', 4: 'yellow' };
    let close;
    const onKey = (e) => { const c = keys[e.key.toLowerCase()]; if (c) { e.preventDefault(); pick(c); } };
    const pick = (c) => { document.removeEventListener('keydown', onKey, true); close(); done(c); };
    const body = h('div', { class: 'colorpick' }, ['red', 'blue', 'green', 'yellow'].map((c, i) =>
      h('button', { type: 'button', style: { background: `var(--${c})`, color: c === 'yellow' ? '#4a3b00' : '#fff' }, onclick: () => pick(c) }, `${COLOR_NAMES[c]} (${i + 1})`)));
    close = modal('Choose a color', body, [{ label: 'Cancel', onClick: () => document.removeEventListener('keydown', onKey, true) }]);
    document.addEventListener('keydown', onKey, true);
  },
  draw() { if (S.game?.turn === S.me) A.run('game:draw'); },
  pass() { A.run('game:pass'); },
  uno() { A.run('game:uno'); },
  catchUno: (playerId) => A.run('game:catch', { playerId }),
  async sendChat(text) { return net.request('chat:send', { text }); },
  async quick(id) { const r = await net.request('chat:quick', { id }); if (!r.ok) toast(r.error === 'RATE_LIMITED' ? 'Slow down a little!' : r.error === 'MUTED' ? 'You are muted for a moment.' : errText(r.error)); },
  reportDialog(m, reasons) {
    modal(`Report ${m.name}?`, h('div', {}, h('p', {}, `“${m.text}”`), h('p', { class: 'hint' }, 'Reports are reviewed. Several reports will mute a player.')),
      [...reasons.map(([id, label]) => ({ label, onClick: async () => { const r = await net.request('chat:report', { messageId: m.id, reason: id }); toast(r.ok ? 'Thanks – report sent.' : r.error === 'ALREADY_REPORTED' ? 'You already reported that message.' : 'Could not send report.'); } })), { label: 'Cancel' }]);
  },
  inviteUrl() { const code = S.room.code; return cg.inviteLink(code) || `${location.origin}${location.pathname}?room=${code}`; },
  async copyCode() { toast((await copyText(S.room.code)) ? 'Room code copied!' : `Room code: ${S.room.code}`); },
  async copyLink() { const u = A.inviteUrl(); toast((await copyText(u)) ? 'Invite link copied!' : u, 4000); },
  async share() { try { await navigator.share({ title: 'ColorClash', text: `Join my ColorClash game! Code: ${S.room.code}`, url: A.inviteUrl() }); } catch { /* cancelled */ } },
  setMusic(on) { setPrefs({ music: on }); music.setEnabled(on); if (S.room) render(); },
  toggleMusic() { A.setMusic(!getPrefs().music); },
  toggleSound() { const on = !getPrefs().sound; setPrefs({ sound: on }); audio.setMuted(!on); render(); },
  openHowTo() {
    modal('How to play', h('div', {},
      h('ul', {},
        h('li', {}, 'Play a card that matches the top card by color, number or symbol. Wilds go anywhere.'),
        h('li', {}, 'Skip ⊘ skips the next player. Reverse ⇄ flips direction (acts like Skip with 2 players).'),
        h('li', {}, '+2 and +4 make the next player draw – unless they stack another +2/+4 on top! Penalties add up (+2, +2, +4 = 8 cards).'),
        h('li', {}, 'No playable card? Draw one. If it fits you may play it, or pass.'),
        h('li', {}, 'With one card left press UNO! before someone catches you (+2 cards penalty).'),
        h('li', {}, 'First to empty their hand wins the round.'),
        h('li', {}, 'No friends online? Choose Play Solo, or add bots in a private room lobby to fill up to 4 seats.')),
      h('p', { class: 'hint' }, 'Keyboard: ← → select a card, Enter play, D draw, P pass, U UNO, C chat, M music, R/B/G/Y pick a color.')));
  },
  openSettings() {
    const p = getPrefs();
    const pct = h('span', { class: 'hint' }, `${Math.round(p.musicVolume * 100)}%`);
    modal('Settings', h('div', { class: 'panel' },
      h('label', { class: 'opt' }, h('span', {}, '🎵 Background music'), h('input', { class: 'switch', type: 'checkbox', checked: p.music, onchange: (e) => A.setMusic(e.target.checked) })),
      h('label', { class: 'opt' }, h('span', {}, 'Music volume'), pct),
      h('input', { type: 'range', min: 0, max: 100, value: Math.round(p.musicVolume * 100), 'aria-label': 'Music volume',
        oninput: (e) => { const v = +e.target.value / 100; setPrefs({ musicVolume: v }); music.setVolume(v); pct.textContent = `${e.target.value}%`; } }),
      h('label', { class: 'opt' }, h('span', {}, 'Sound effects'), h('input', { class: 'switch', type: 'checkbox', checked: p.sound, onchange: (e) => { setPrefs({ sound: e.target.checked }); audio.setMuted(!e.target.checked); } })),
      h('label', { class: 'opt' }, h('span', {}, 'Reduce motion'), h('input', { class: 'switch', type: 'checkbox', checked: p.reduceMotion, onchange: (e) => setPrefs({ reduceMotion: e.target.checked }) }))));
  },
};

// ---------------------------------------------------------------- server events
function setRoom(room) {
  const prev = S.room;
  S.room = room; S.offset = room.serverNow - Date.now();
  if (prev && prev.state !== 'lobby' && room.state === 'lobby') { S.game = null; S.over = null; S.prevHand = new Set(); }
  if (room.state === 'playing' && prev?.state !== 'playing') { S.over = null; S.prevHand = new Set(); }
  cg.updateRoom({ roomId: room.code, isJoinable: room.state === 'lobby' && room.players.length < room.maxPlayers, inviteParams: { roomId: room.code } });
}

function onGameEvent(e) {
  const seat = (id) => (id === S.me ? document.querySelector('.hand') : document.querySelector(`[data-seat="${id}"]`));
  const discard = document.querySelector('.discard');
  switch (e.type) {
    case 'play': {
      audio.play(e.card.kind === 'plus2' || e.card.kind === 'plus4' ? 'plus' : 'play');
      const from = e.playerId === S.me ? (document.querySelector(`.hand .card[data-id="${e.card.id}"]`) || seat(S.me)) : seat(e.playerId);
      fly({ card: e.card, from, to: discard });
      break;
    }
    case 'draw': {
      audio.play('draw');
      const n = Math.min(e.count, 5);
      for (let i = 0; i < n; i++) fly({ from: document.querySelector('.drawpile'), to: seat(e.playerId), delay: i * 90, dur: 320 });
      if (e.penalty && e.count > 1) toast(`${nameOf(e.playerId)} drew ${e.count} cards!`);
      break;
    }
    case 'penalty': break;
    case 'uno': audio.play('uno'); toast(`${nameOf(e.playerId)}: UNO!`); break;
    case 'uno-vulnerable': if (e.playerId !== S.me) toast(`${nameOf(e.playerId)} has one card – catch them!`); break;
    case 'caught': audio.play('plus'); toast(`${nameOf(e.playerId)} forgot UNO and draws ${e.count}!`); break;
    case 'skip': toast(`${nameOf(e.playerId)} was skipped`); break;
    case 'reverse': toast('Direction reversed'); break;
    case 'timeout': toast(`${nameOf(e.playerId)} ran out of time`); break;
    case 'left': toast(`${nameOf(e.playerId)} left the game`); break;
    case 'start': S.dealRound = `${S.room?.code}:${S.room?.round}`; toast('Game on!'); break;
    default: break;
  }
}

function wire() {
  net.on('session', ({ playerId }) => { S.me = playerId; setTimeout(handleInvite, 350); });
  net.on('room:joined', ({ room, you, resumed }) => {
    S.me = you; if (!resumed) { S.game = null; S.over = null; chat.clear(); }
    setRoom(room); render();
    if (resumed) toast('Reconnected!');
  });
  net.on('room:update', (room) => { setRoom(room); render(); });
  net.on('room:left', ({ reason }) => {
    S.room = null; S.game = null; S.over = null; S.deadline = null; chat.clear(); cg.leftRoom(); render();
    if (reason === 'kicked') toast('You were removed from the room.'); else if (reason === 'timeout') toast('You were disconnected for too long.');
  });
  net.on('game:state', (g) => {
    const prevTurn = S.game?.turn;
    S.game = g; S.deadline = g.deadline ? g.deadline - g.serverNow + Date.now() : null;
    if (g.turn === S.me && prevTurn !== S.me && g.winner === null) audio.play('turn');
    render();
  });
  net.on('game:event', onGameEvent);
  net.on('game:over', (o) => { S.over = o; S.overAt = Date.now(); audio.play(o.winner === S.me ? 'win' : 'turn'); if (o.winner === S.me) celebrate(); render(); });
  net.on('chat:history', (list) => chat.setHistory(list));
  net.on('chat:message', (m) => { if (!S.chatDisabled) chat.add(m); });
  net.on('chat:muted', () => toast('You were muted after several reports.'));
}

function handleInvite() {
  if (inviteDone) return;
  const code = (new URLSearchParams(location.search).get('room') || cg.inviteRoom() || '').toUpperCase();
  if (!code) { if (cg.isInstantMultiplayer() && !S.room) { inviteDone = true; A.createRoom(); } return; }
  inviteDone = true;
  try { history.replaceState(null, '', location.pathname); } catch { /* sandboxed iframe */ }
  if (S.room) { if (S.room.code !== code) toast('Leave your current room to use that invite.'); return; }
  A.join(code);
}

// ---------------------------------------------------------------- misc
setInterval(() => {
  const bar = document.querySelector('.timer i'); const num = document.querySelector('.timer-num');
  if (bar && S.deadline) {
    const left = Math.max(0, S.deadline - Date.now()); const total = Math.max(+bar.dataset.total || 0, left, 1);
    bar.style.transform = `scaleX(${Math.min(1, left / total)})`;
    if (num) num.textContent = `⏱ ${Math.ceil(left / 1000)}s`;
  }
  const cd = document.querySelector('.countdown');
  if (cd?.dataset.at) { const s = Math.max(0, Math.ceil((+cd.dataset.at - S.offset - Date.now()) / 1000)); cd.textContent = `Starting in ${s}s…`; }
}, 250);

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target; if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) return;
  const k = e.key.toLowerCase();
  if (k === 'm') { e.preventDefault(); A.toggleMusic(); return; }
  if (k === 'c' && S.room && !S.chatDisabled) { e.preventDefault(); chat.setOpen(!S.chatOpen); return; }
  if (document.querySelector('.overlay') || keyFor() !== 'table' || !S.game) return;
  const g = S.game; const myTurn = g.turn === S.me && g.winner === null;
  if (k === 'd' && myTurn && g.drawnCardId === null) A.draw();
  else if (k === 'p' && myTurn && g.drawnCardId !== null) A.pass();
  else if (k === 'u') A.uno();
});

function setConn(status) {
  S.conn = status; const el = document.getElementById('conn');
  el.classList.toggle('hidden', status === 'connected' || status === 'connecting');
  el.textContent = status === 'taken-over' ? 'This game was opened in another tab. Reload to play here.' : 'Connection lost – reconnecting…';
}

function boot() {
  cg.loadingStart();
  const p = getPrefs();
  if (!p.name?.trim()) setPrefs({ name: `Guest${Math.floor(Math.random() * 9000 + 1000)}` });
  audio.setMuted(!getPrefs().sound);
  music.init({ enabled: getPrefs().music, volume: getPrefs().musicVolume });
  chat = createChat(S, A);
  cg.onSettings((s) => { S.chatDisabled = s.disableChat; setExternal(s.muteAudio); chat.sync(); });
  cg.init().then((ok) => { if (ok) { cg.onJoinRequest(async (code) => { if (S.room) await A.leave(); A.join(code); }); handleInvite(); } });
  try {
    net.connect({ name: getPrefs().name, avatar: getPrefs().avatar }, { onStatus: setConn });
    wire();
  } catch (e) {
    app.replaceChildren(h('main', { class: 'menu' }, h('div', { class: 'dialog' }, h('h2', {}, 'Cannot start'), h('p', {}, e.message))));
    cg.loadingStop(); return;
  }
  render();
  requestAnimationFrame(() => cg.loadingStop());
}
boot();
window.__cc = { S, A, render, music }; // handy for debugging and automated tests
