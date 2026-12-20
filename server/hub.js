// Hub: rooms, lobby, game flow, turn timers, reconnection, chat wiring, public matchmaking.
// Transport-agnostic: give it send(playerId, event, payload) and call handle()/connect()/disconnect().
import * as R from '../shared/rules.js';
import { Chat, QUICK_MESSAGES } from './chat.js';
import { chooseMove, BOT_NAMES } from './bot.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const realClock = { now: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) };

export const DEFAULT_CONFIG = {
  maxPlayers: 4, minPlayers: 2,
  reconnectGraceMs: 60_000,   // in a running game
  lobbyGraceMs: 20_000,       // in lobby/results
  offlineTurnMs: 2_500,       // a disconnected player's turn is auto-played after this
  maxTimeoutsInRow: 3,        // connected-but-idle players are removed after this many timeouts
  publicAutoStartMs: 8_000,
  botDelayMs: [900, 1700],        // bots 'think' for a human-like moment
  botCatchChance: 0.6, botCatchDelayMs: [1800, 3200], // leaves humans time to press UNO first
  botForgetUno: 0.12,
  extraBlocked: [],
  onReport: () => {},
};

const ok = (extra = {}) => ({ ok: true, ...extra });
const fail = (error) => ({ ok: false, error });

function cleanName(n) {
  const s = String(n ?? '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return s || `Guest${Math.floor(Math.random() * 9000 + 1000)}`;
}
const cleanAvatar = (a) => (Number.isInteger(a) && a >= 0 && a < 12 ? a : Math.floor(Math.random() * 12));

export function sanitizeSettings(input = {}, base = R.DEFAULT_SETTINGS) {
  const s = { ...base };
  for (const k of ['stacking', 'plus2OnPlus2', 'plus4OnPlus4', 'crossStack', 'strictWild4', 'drawThenPlay']) {
    if (typeof input[k] === 'boolean') s[k] = input[k];
  }
  if (Number.isInteger(input.startingHand)) s.startingHand = Math.min(10, Math.max(5, input.startingHand));
  if (Number.isInteger(input.turnSeconds)) s.turnSeconds = input.turnSeconds === 0 ? 0 : Math.min(90, Math.max(10, input.turnSeconds));
  return s;
}

function cardPoints(c) {
  if (c.kind === 'number') return c.value;
  return c.kind === 'wild' || c.kind === 'plus4' ? 50 : 20;
}

export class Hub {
  constructor({ send, clock = realClock, rng = Math.random, config = {} }) {
    this.send = send;
    this.clock = clock;
    this.rng = rng;
    this.cfg = { ...DEFAULT_CONFIG, ...config };
    this.players = new Map(); // id -> { id, name, avatar, roomCode, connected, timeouts, graceTimer }
    this.rooms = new Map();   // code -> room
    this.botSeq = 0;
  }

  // ---------- connection lifecycle ----------
  connect(playerId, profile = {}) {
    let p = this.players.get(playerId);
    if (!p) {
      p = { id: playerId, name: cleanName(profile.name), avatar: cleanAvatar(profile.avatar), roomCode: null, connected: true, timeouts: 0, graceTimer: null };
      this.players.set(playerId, p);
    }
    p.connected = true;
    if (p.graceTimer) { this.clock.clearTimeout(p.graceTimer); p.graceTimer = null; }
    const room = p.roomCode && this.rooms.get(p.roomCode);
    if (room) this.#sendFullSnapshot(room, p, true);
    return p;
  }

  disconnect(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = false;
    const room = p.roomCode && this.rooms.get(p.roomCode);
    if (!room) { this.players.delete(playerId); return; }
    this.#broadcastRoom(room);
    const grace = room.state === 'playing' ? this.cfg.reconnectGraceMs : this.cfg.lobbyGraceMs;
    p.graceTimer = this.clock.setTimeout(() => this.#leave(p, 'timeout'), grace);
    if (room.state === 'playing' && R.currentPlayer(room.game) === playerId) this.#armTurn(room); // speed up
  }

  // ---------- event router ----------
  handle(playerId, event, data = {}) {
    const p = this.players.get(playerId);
    if (!p) return fail('NO_SESSION');
    p.timeouts = 0;
    const room = p.roomCode ? this.rooms.get(p.roomCode) : null;
    switch (event) {
      case 'profile:set':
        p.name = cleanName(data.name); p.avatar = cleanAvatar(data.avatar);
        if (room) this.#broadcastRoom(room);
        return ok({ name: p.name, avatar: p.avatar });
      case 'room:create': return this.#createRoom(p, data);
      case 'room:join': return this.#join(p, String(data.code ?? '').toUpperCase().trim());
      case 'match:find': return this.#findPublic(p);
      case 'room:leave': return room ? (this.#leave(p, 'left'), ok()) : fail('NOT_IN_ROOM');
      default: break;
    }
    if (!room) return fail('NOT_IN_ROOM');
    switch (event) {
      case 'room:ready': return this.#ready(room, p, !!data.ready);
      case 'room:settings': return this.#settings(room, p, data);
      case 'room:start': return this.#hostStart(room, p);
      case 'room:kick': return this.#kick(room, p, data.playerId);
      case 'room:addBot': return this.#addBot(room, p);
      case 'room:rematch': return this.#rematch(room, p);
      case 'game:play': return this.#act(room, p, () => R.playCard(room.game, p.id, data.cardId, data.color, this.rng));
      case 'game:draw': return this.#act(room, p, () => R.draw(room.game, p.id, this.rng));
      case 'game:pass': return this.#act(room, p, () => R.pass(room.game, p.id));
      case 'game:uno': return this.#uno(room, p);
      case 'game:catch': return this.#catch(room, p, data.playerId);
      case 'chat:send': return this.#chat(room, p, data.text, null);
      case 'chat:quick': return this.#chat(room, p, null, data.id);
      case 'chat:report': return this.#report(room, p, data.messageId, data.reason);
      default: return fail('UNKNOWN_EVENT');
    }
  }

  // ---------- rooms ----------
  #newCode() {
    let code;
    do { code = Array.from({ length: 5 }, () => CODE_ALPHABET[Math.floor(this.rng() * CODE_ALPHABET.length)]).join(''); }
    while (this.rooms.has(code));
    return code;
  }

  #create(p, data, isPublic) {
    if (p.roomCode) return fail('ALREADY_IN_ROOM');
    if (data.name) p.name = cleanName(data.name);
    if (Number.isInteger(data.avatar)) p.avatar = cleanAvatar(data.avatar);
    const room = {
      code: this.#newCode(), hostId: p.id, isPublic, state: 'lobby',
      settings: sanitizeSettings(data.settings), members: [p.id], ready: new Set(isPublic ? [p.id] : []), wins: {},
      game: null, round: 0, turnTimer: null, deadline: null, autoStartTimer: null, autoStartAt: null,
      chat: new Chat({ now: this.clock.now, extraBlocked: this.cfg.extraBlocked, onReport: this.cfg.onReport }),
    };
    this.rooms.set(room.code, room);
    p.roomCode = room.code;
    room.chat.system(`${p.name} created the room`);
    this.#sendFullSnapshot(room, p, false);
    return ok({ code: room.code });
  }

  #createRoom(p, data) {
    if (!data.solo) return this.#create(p, data, false);
    // Solo: private room, no turn timer (nobody to wait for), bots fill the table and the game starts at once.
    const r = this.#create(p, { ...data, settings: { turnSeconds: 0, ...data.settings } }, false);
    if (!r.ok) return r;
    const room = this.rooms.get(r.code);
    const n = Number.isInteger(data.bots) ? Math.min(this.cfg.maxPlayers - 1, Math.max(1, data.bots)) : this.cfg.maxPlayers - 1;
    for (let i = 0; i < n; i++) this.#addBotTo(room);
    const s = this.#start(room);
    return s.ok ? r : s;
  }

  #addBot(room, p) {
    if (room.hostId !== p.id) return fail('HOST_ONLY');
    if (room.state !== 'lobby') return fail('NOT_IN_LOBBY');
    if (room.isPublic) return fail('PUBLIC_ROOM');
    if (room.members.length >= this.cfg.maxPlayers) return fail('ROOM_FULL');
    const bot = this.#addBotTo(room);
    this.#broadcastRoom(room);
    this.#broadcast(room, 'chat:message', room.chat.history.at(-1));
    return ok({ playerId: bot.id });
  }

  #addBotTo(room) {
    const used = new Set(room.members.map((id) => this.players.get(id)?.name));
    const pool = BOT_NAMES.filter((n) => !used.has(n));
    const bot = { id: `bot-${++this.botSeq}`, name: pool[Math.floor(this.rng() * pool.length)] ?? `Bot ${this.botSeq}`, avatar: Math.floor(this.rng() * 12),
      roomCode: room.code, connected: true, timeouts: 0, graceTimer: null, bot: true };
    this.players.set(bot.id, bot);
    room.members.push(bot.id); room.ready.add(bot.id);
    room.chat.system(`${bot.name} (bot) joined`);
    return bot;
  }

  #isBot(id) { return !!this.players.get(id)?.bot; }

  #join(p, code) {
    if (p.roomCode) return fail('ALREADY_IN_ROOM');
    const room = this.rooms.get(code);
    if (!room) return fail('ROOM_NOT_FOUND');
    if (room.state === 'playing') return fail('GAME_IN_PROGRESS');
    if (room.members.length >= this.cfg.maxPlayers) return fail('ROOM_FULL');
    return this.#addMember(room, p);
  }

  #addMember(room, p) {
    room.members.push(p.id);
    p.roomCode = room.code;
    if (room.isPublic) room.ready.add(p.id);
    room.chat.system(`${p.name} joined`);
    this.#sendFullSnapshot(room, p, false);
    this.#broadcastRoom(room);
    this.#broadcast(room, 'chat:message', room.chat.history.at(-1));
    this.#maybeAutoStart(room);
    return ok({ code: room.code });
  }

  #findPublic(p) {
    if (p.roomCode) return fail('ALREADY_IN_ROOM');
    const open = [...this.rooms.values()].find((r) => r.isPublic && r.state === 'lobby' && r.members.length < this.cfg.maxPlayers);
    return open ? this.#addMember(open, p) : this.#create(p, {}, true);
  }

  #leave(p, why) {
    if (p.graceTimer) { this.clock.clearTimeout(p.graceTimer); p.graceTimer = null; }
    const room = this.rooms.get(p.roomCode);
    p.roomCode = null;
    if (!p.connected || p.bot) this.players.delete(p.id);
    if (!room) return;
    const idx = room.members.indexOf(p.id);
    if (idx >= 0) room.members.splice(idx, 1);
    room.ready.delete(p.id);
    this.send(p.id, 'room:left', { reason: why });

    if (!room.members.some((id) => !this.#isBot(id))) { this.#destroy(room); return; } // nobody human left
    if (room.hostId === p.id) {
      const humans = room.members.filter((id) => !this.#isBot(id));
      room.hostId = humans.find((id) => this.players.get(id)?.connected) ?? humans[0];
    }
    room.chat.system(`${p.name} ${why === 'kicked' ? 'was removed' : 'left'}`);
    this.#broadcast(room, 'chat:message', room.chat.history.at(-1));

    if (room.state === 'playing') {
      const wasCurrent = R.currentPlayer(room.game) === p.id;
      const r = R.removePlayer(room.game, p.id);
      if (r.ok && room.game.winner !== null) { this.#finishRound(room); }
      else if (r.ok) { this.#broadcast(room, 'game:event', { type: 'left', playerId: p.id }); this.#pushState(room); if (wasCurrent) this.#armTurn(room); }
    }
    this.#broadcastRoom(room);
    this.#maybeAutoStart(room);
  }

  #destroy(room) {
    this.clock.clearTimeout(room.turnTimer);
    this.clock.clearTimeout(room.autoStartTimer);
    this.clock.clearTimeout(room.botTimer);
    for (const [id, pl] of this.players) if (pl.bot && pl.roomCode === room.code) this.players.delete(id);
    this.rooms.delete(room.code);
  }

  #ready(room, p, ready) {
    if (room.state !== 'lobby') return fail('NOT_IN_LOBBY');
    if (room.isPublic) return fail('PUBLIC_ROOM');
    if (ready) room.ready.add(p.id); else room.ready.delete(p.id);
    this.#broadcastRoom(room);
    return ok();
  }

  #settings(room, p, data) {
    if (room.hostId !== p.id) return fail('HOST_ONLY');
    if (room.state !== 'lobby') return fail('NOT_IN_LOBBY');
    if (room.isPublic) return fail('PUBLIC_ROOM');
    room.settings = sanitizeSettings(data, room.settings);
    room.ready = new Set([...room.ready].filter((id) => id === room.hostId || this.#isBot(id))); // settings changed: humans re-confirm
    this.#broadcastRoom(room);
    return ok({ settings: room.settings });
  }

  #kick(room, p, targetId) {
    if (room.hostId !== p.id) return fail('HOST_ONLY');
    if (room.state === 'playing') return fail('GAME_IN_PROGRESS');
    const t = this.players.get(targetId);
    if (!t || t.roomCode !== room.code || t.id === p.id) return fail('BAD_TARGET');
    this.#leave(t, 'kicked');
    return ok();
  }

  #hostStart(room, p) {
    if (room.hostId !== p.id) return fail('HOST_ONLY');
    return this.#start(room);
  }

  #start(room) {
    if (room.state !== 'lobby') return fail('NOT_IN_LOBBY');
    if (room.members.length < this.cfg.minPlayers) return fail('NEED_MORE_PLAYERS');
    const everyoneReady = room.members.every((id) => (id === room.hostId || room.isPublic || room.ready.has(id)) && this.players.get(id)?.connected);
    if (!everyoneReady) return fail('NOT_ALL_READY');
    this.clock.clearTimeout(room.autoStartTimer); room.autoStartAt = null;
    const order = [...room.members];
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    room.game = R.createGame(order, room.settings, this.rng);
    room.state = 'playing';
    room.round++;
    for (const id of order) room.wins[id] ??= 0;
    room.chat.system(`Round ${room.round} started`);
    this.#broadcast(room, 'chat:message', room.chat.history.at(-1));
    this.#broadcastRoom(room);
    this.#broadcast(room, 'game:event', { type: 'start' });
    this.#armTurn(room);
    return ok();
  }

  #maybeAutoStart(room) {
    if (!room.isPublic || room.state !== 'lobby') return;
    this.clock.clearTimeout(room.autoStartTimer); room.autoStartAt = null;
    if (room.members.length < this.cfg.minPlayers) { this.#broadcastRoom(room); return; }
    if (room.members.length >= this.cfg.maxPlayers) { this.#start(room); return; }
    room.autoStartAt = this.clock.now() + this.cfg.publicAutoStartMs;
    room.autoStartTimer = this.clock.setTimeout(() => this.#start(room), this.cfg.publicAutoStartMs);
    this.#broadcastRoom(room);
  }

  #rematch(room, p) {
    if (room.hostId !== p.id) return fail('HOST_ONLY');
    if (room.state !== 'results') return fail('NOT_IN_RESULTS');
    room.state = 'lobby'; room.game = null; room.deadline = null;
    room.ready = new Set(room.isPublic ? room.members : [room.hostId, ...room.members.filter((id) => this.#isBot(id))]);
    this.#broadcastRoom(room);
    this.#maybeAutoStart(room);
    return ok();
  }

  // ---------- game flow ----------
  #act(room, p, fn) {
    if (room.state !== 'playing') return fail('NOT_PLAYING');
    const before = { top: room.game.discard.at(-1), pending: room.game.pending };
    const res = fn();
    if (!res.ok) return res;
    const g = room.game;
    const events = [];
    if (res.drawn !== undefined) {
      events.push({ type: 'draw', playerId: p.id, count: res.count, penalty: before.pending > 0 });
    } else {
      const card = g.discard.at(-1);
      if (card !== before.top) {
        events.push({ type: 'play', playerId: p.id, card, color: g.currentColor });
        if (card.kind === 'reverse') events.push({ type: 'reverse' });
        if (card.kind === 'plus2' || card.kind === 'plus4') events.push({ type: 'penalty', pending: g.pending });
        if (res.skippedPlayer) events.push({ type: 'skip', playerId: res.skippedPlayer });
        if (g.unoVulnerable === p.id) events.push({ type: 'uno-vulnerable', playerId: p.id });
      } else events.push({ type: 'pass', playerId: p.id });
    }
    this.#afterMove(room, events);
    return ok();
  }

  #uno(room, p) {
    if (room.state !== 'playing') return fail('NOT_PLAYING');
    const r = R.callUno(room.game, p.id);
    if (!r.ok) return r;
    this.#afterMove(room, [{ type: 'uno', playerId: p.id }], false);
    return ok();
  }

  #catch(room, p, targetId) {
    if (room.state !== 'playing') return fail('NOT_PLAYING');
    const r = R.catchUno(room.game, p.id, targetId, this.rng);
    if (!r.ok) return r;
    this.#afterMove(room, [{ type: 'caught', playerId: targetId, catcher: p.id, count: r.count }], false);
    return ok();
  }

  #botAct(room, id) {
    if (this.rooms.get(room.code) !== room || room.state !== 'playing' || R.currentPlayer(room.game) !== id) return;
    const bot = this.players.get(id); if (!bot) return;
    const m = chooseMove(room.game, id, this.rng, { forgetUno: this.cfg.botForgetUno });
    if (m.action === 'play') {
      if (m.uno) this.#uno(room, bot);
      this.#act(room, bot, () => R.playCard(room.game, id, m.cardId, m.color, this.rng));
    } else if (m.action === 'pass') this.#act(room, bot, () => R.pass(room.game, id));
    else this.#act(room, bot, () => R.draw(room.game, id, this.rng));
  }

  // When someone is left on one card without UNO, a bot (not that player) may catch them after a delay.
  #scheduleBotCatch(room) {
    const target = room.game.unoVulnerable;
    if (target === null || target === undefined) return;
    const bots = room.members.filter((id) => id !== target && this.#isBot(id));
    if (!bots.length || this.rng() > this.cfg.botCatchChance) return;
    const catcher = bots[Math.floor(this.rng() * bots.length)];
    const [lo, hi] = this.cfg.botCatchDelayMs;
    this.clock.setTimeout(() => {
      if (this.rooms.get(room.code) !== room || room.state !== 'playing' || room.game.unoVulnerable !== target) return;
      const c = this.players.get(catcher); if (c) this.#catch(room, c, target);
    }, lo + this.rng() * (hi - lo));
  }

  #afterMove(room, events, rearm = true) {
    for (const e of events) this.#broadcast(room, 'game:event', e);
    if (events.some((e) => e.type === 'uno-vulnerable')) this.#scheduleBotCatch(room);
    if (room.game.winner !== null) { this.#finishRound(room); return; }
    if (rearm) this.#armTurn(room);
    this.#pushState(room);
  }

  #armTurn(room) {
    this.clock.clearTimeout(room.turnTimer); this.clock.clearTimeout(room.botTimer);
    room.turnTimer = null; room.deadline = null; room.botTimer = null;
    if (room.state !== 'playing' || room.game.winner !== null) return;
    const id = R.currentPlayer(room.game);
    const online = this.players.get(id)?.connected;
    let ms = online ? room.settings.turnSeconds * 1000 : this.cfg.offlineTurnMs;
    if (online && room.settings.turnSeconds === 0) ms = 0;
    if (ms > 0) {
      room.deadline = this.clock.now() + ms;
      room.turnTimer = this.clock.setTimeout(() => this.#turnExpired(room, id), ms);
    }
    if (this.#isBot(id)) {
      const [lo, hi] = this.cfg.botDelayMs;
      room.botTimer = this.clock.setTimeout(() => this.#botAct(room, id), lo + this.rng() * (hi - lo));
    }
    this.#pushState(room);
  }

  #turnExpired(room, id) {
    if (room.state !== 'playing' || R.currentPlayer(room.game) !== id) return;
    const p = this.players.get(id);
    const was = { top: room.game.discard.at(-1), pending: room.game.pending };
    const res = R.autoMove(room.game, id, this.rng);
    if (!res.ok) return;
    if (p?.connected && !p.bot && ++p.timeouts >= this.cfg.maxTimeoutsInRow) {
      this.#broadcast(room, 'game:event', { type: 'timeout', playerId: id });
      this.#leave(p, 'kicked');
      return;
    }
    const ev = res.drawn !== undefined ? { type: 'draw', playerId: id, count: res.count, penalty: was.pending > 0, auto: true } : { type: 'pass', playerId: id, auto: true };
    this.#afterMove(room, [{ type: 'timeout', playerId: id }, ev]);
  }

  #finishRound(room) {
    this.clock.clearTimeout(room.turnTimer); this.clock.clearTimeout(room.botTimer); room.turnTimer = null; room.botTimer = null; room.deadline = null;
    const g = room.game;
    room.state = 'results';
    room.wins[g.winner] = (room.wins[g.winner] ?? 0) + 1;
    const results = g.players.map((id) => ({
      id, name: this.players.get(id)?.name ?? '?', cards: g.hands[id].length,
      points: g.hands[id].reduce((s, c) => s + cardPoints(c), 0), wins: room.wins[id] ?? 0,
    }));
    room.chat.system(`${this.players.get(g.winner)?.name ?? 'Someone'} won the round`);
    this.#broadcast(room, 'chat:message', room.chat.history.at(-1));
    this.#broadcast(room, 'game:over', { winner: g.winner, results });
    this.#broadcastRoom(room);
    this.#pushState(room);
  }

  // ---------- chat ----------
  #chat(room, p, text, quickId) {
    const r = room.chat.post(p, text, { quick: quickId });
    if (!r.ok) return r;
    this.#broadcast(room, 'chat:message', r.message);
    return ok({ id: r.message.id });
  }

  #report(room, p, messageId, reason) {
    const r = room.chat.report(p.id, messageId, reason);
    if (!r.ok) return r;
    if (r.muted) {
      const t = this.players.get(r.targetId);
      this.send(r.targetId, 'chat:muted', { reason: 'reports' });
      room.chat.system(`${t?.name ?? 'A player'} was muted after multiple reports`);
      this.#broadcast(room, 'chat:message', room.chat.history.at(-1));
    }
    return ok();
  }

  // ---------- output ----------
  roomView(room) {
    return {
      code: room.code, hostId: room.hostId, state: room.state, isPublic: room.isPublic, settings: room.settings,
      maxPlayers: this.cfg.maxPlayers, round: room.round, autoStartAt: room.autoStartAt, serverNow: this.clock.now(),
      players: room.members.map((id) => {
        const p = this.players.get(id);
        return { id, name: p?.name, avatar: p?.avatar, connected: !!p?.connected, bot: !!p?.bot, ready: id === room.hostId || room.ready.has(id), host: id === room.hostId, wins: room.wins[id] ?? 0 };
      }),
      quickMessages: QUICK_MESSAGES,
    };
  }

  #broadcast(room, event, payload) {
    for (const id of room.members) if (this.players.get(id)?.connected) this.send(id, event, payload);
  }
  #broadcastRoom(room) { this.#broadcast(room, 'room:update', this.roomView(room)); }

  #pushState(room) {
    if (!room.game) return;
    for (const id of room.members) {
      if (!this.players.get(id)?.connected || !room.game.hands[id]) continue;
      this.send(id, 'game:state', { ...R.viewFor(room.game, id), deadline: room.deadline, serverNow: this.clock.now(), round: room.round });
    }
  }

  #sendFullSnapshot(room, p, resumed) {
    this.send(p.id, 'room:joined', { room: this.roomView(room), you: p.id, resumed });
    this.send(p.id, 'chat:history', room.chat.history);
    if (resumed) {
      this.#broadcastRoom(room);
      if (room.game && room.game.hands[p.id]) {
        this.send(p.id, 'game:state', { ...R.viewFor(room.game, p.id), deadline: room.deadline, serverNow: this.clock.now(), round: room.round });
      }
    }
  }
}
