import test from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from './hub.js';
import * as R from '../shared/rules.js';

function env(config = {}) {
  let t = 1_000_000; let seq = 0; const timers = new Map();
  const clock = {
    now: () => t,
    setTimeout: (f, ms) => { const id = ++seq; timers.set(id, { f, at: t + ms }); return id; },
    clearTimeout: (id) => timers.delete(id),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        t = next[1].at; timers.delete(next[0]); next[1].f();
      }
      t = end;
    },
    pending: () => timers.size,
  };
  const inbox = {};
  const hub = new Hub({ send: (id, event, payload) => (inbox[id] ??= []).push({ event, payload, at: clock.now() }), clock, config });
  const last = (id, event) => [...(inbox[id] ?? [])].reverse().find((m) => m.event === event)?.payload;
  const all = (id, event) => (inbox[id] ?? []).filter((m) => m.event === event).map((m) => m.payload);
  return { hub, clock, inbox, last, all };
}
const room = (e) => [...e.hub.rooms.values()][0];

test('host adds bots in the lobby: up to 4 seats, ready automatically, can be removed', () => {
  const e = env(); e.hub.connect('A'); e.hub.connect('B');
  const code = e.hub.handle('A', 'room:create', {}).code;
  e.hub.handle('B', 'room:join', { code });
  assert.equal(e.hub.handle('B', 'room:addBot').error, 'HOST_ONLY');
  const r1 = e.hub.handle('A', 'room:addBot'); assert.ok(r1.ok);
  const r2 = e.hub.handle('A', 'room:addBot'); assert.ok(r2.ok);
  assert.equal(e.hub.handle('A', 'room:addBot').error, 'ROOM_FULL');
  const v = e.last('A', 'room:update');
  assert.equal(v.players.length, 4);
  assert.equal(v.players.filter((p) => p.bot).length, 2);
  assert.ok(v.players.filter((p) => p.bot).every((p) => p.ready && p.connected));
  assert.equal(new Set(v.players.map((p) => p.name)).size, 4, 'bot names are unique');
  assert.ok(e.hub.handle('A', 'room:kick', { playerId: r1.playerId }).ok);
  assert.equal(e.last('B', 'room:update').players.length, 3);
  assert.ok(!e.hub.players.has(r1.playerId), 'removed bot is forgotten');
});

test('two humans can start with no bots, or with bots filling the table', () => {
  const e = env(); e.hub.connect('A'); e.hub.connect('B');
  const code = e.hub.handle('A', 'room:create', {}).code;
  e.hub.handle('B', 'room:join', { code }); e.hub.handle('B', 'room:ready', { ready: true });
  assert.ok(e.hub.handle('A', 'room:start').ok);
  assert.equal(room(e).game.players.length, 2);

  const f = env(); f.hub.connect('A'); f.hub.connect('B');
  const c2 = f.hub.handle('A', 'room:create', {}).code;
  f.hub.handle('B', 'room:join', { code: c2 }); f.hub.handle('A', 'room:addBot'); f.hub.handle('A', 'room:addBot');
  f.hub.handle('B', 'room:ready', { ready: true });
  assert.ok(f.hub.handle('A', 'room:start').ok);
  assert.equal(room(f).game.players.length, 4);
});

test('a lone player can start against one bot, but not alone; public rooms refuse bots', () => {
  const e = env(); e.hub.connect('A');
  e.hub.handle('A', 'room:create', {});
  assert.equal(e.hub.handle('A', 'room:start').error, 'NEED_MORE_PLAYERS');
  e.hub.handle('A', 'room:addBot');
  assert.ok(e.hub.handle('A', 'room:start').ok);
  const f = env(); f.hub.connect('P'); f.hub.handle('P', 'match:find');
  assert.equal(f.hub.handle('P', 'room:addBot').error, 'PUBLIC_ROOM');
});

test('settings changes and rematch keep bots ready', () => {
  const e = env(); e.hub.connect('A'); e.hub.handle('A', 'room:create', {}); e.hub.handle('A', 'room:addBot');
  e.hub.handle('A', 'room:settings', { stacking: false });
  assert.equal(e.last('A', 'room:update').players.find((p) => p.bot).ready, true);
  assert.ok(e.hub.handle('A', 'room:start').ok);
});

test('solo: one call makes a 4-player game, turn timer off, bots hidden-info safe', () => {
  const e = env(); e.hub.connect('A', { name: 'Solo' });
  const r = e.hub.handle('A', 'room:create', { solo: true });
  assert.ok(r.ok);
  const rm = room(e);
  assert.equal(rm.state, 'playing');
  assert.equal(rm.game.players.length, 4);
  assert.equal(rm.settings.turnSeconds, 0);
  assert.equal(rm.members.filter((id) => id.startsWith('bot-')).length, 3);
  const s = e.last('A', 'game:state');
  assert.equal(s.myHand.length, 7);
  assert.equal(s.deadline, null);
  assert.equal(e.hub.handle('X', 'room:join', { code: r.code }).error, 'NO_SESSION');
  e.hub.connect('X'); assert.equal(e.hub.handle('X', 'room:join', { code: r.code }).error, 'GAME_IN_PROGRESS');
  // custom bot count
  const f = env(); f.hub.connect('A'); f.hub.handle('A', 'room:create', { solo: true, bots: 1 });
  assert.equal(room(f).game.players.length, 2);
});

test('solo games are played to the end: human + 3 bots, bots think for at least their minimum delay', () => {
  for (let n = 0; n < 25; n++) {
    const e = env(); e.hub.connect('A');
    e.hub.handle('A', 'room:create', { solo: true });
    const rm = room(e); let iter = 0;
    while (rm.state === 'playing' && iter++ < 60_000) {
      const g = rm.game;
      if (R.currentPlayer(g) === 'A') {
        const ids = R.playableIds(g, 'A');
        if (ids.length) assert.ok(e.hub.handle('A', 'game:play', { cardId: ids[0], color: 'red' }).ok);
        else if (g.drawnCardId !== null) e.hub.handle('A', 'game:pass'); else e.hub.handle('A', 'game:draw');
      } else e.clock.advance(50);
    }
    assert.equal(rm.state, 'results', 'round must finish');
    // exact event timestamps: every bot action comes >= 900ms (the configured minimum) after the previous action
    const acts = (e.inbox.A || []).filter((m) => m.event === 'game:event' && ['play', 'draw', 'pass'].includes(m.payload.type));
    for (let i = 1; i < acts.length; i++) {
      if (acts[i].payload.playerId?.startsWith('bot-')) assert.ok(acts[i].at - acts[i - 1].at >= 900, `bot acted after only ${acts[i].at - acts[i - 1].at}ms`);
    }
    const total = rm.game.drawPile.length + rm.game.discard.length + Object.values(rm.game.hands).reduce((a, h) => a + h.length, 0);
    assert.equal(total, 108);
    assert.equal(e.last('A', 'game:over').results.length, 4);
  }
});

test('rematch against bots works; leaving destroys the room and forgets the bots', () => {
  const e = env(); e.hub.connect('A'); e.hub.handle('A', 'room:create', { solo: true });
  const rm = room(e);
  while (rm.state === 'playing') { // let bots win quickly: human just draws
    const g = rm.game; if (R.currentPlayer(g) === 'A') { if (g.drawnCardId !== null) e.hub.handle('A', 'game:pass'); else e.hub.handle('A', 'game:draw'); } else e.clock.advance(2000);
  }
  assert.ok(e.hub.handle('A', 'room:rematch').ok);
  assert.equal(rm.state, 'lobby');
  assert.ok(e.hub.handle('A', 'room:start').ok, 'bots still ready after rematch');
  e.hub.handle('A', 'room:leave');
  assert.equal(e.hub.rooms.size, 0);
  assert.equal([...e.hub.players.values()].filter((p) => p.bot).length, 0);
  assert.equal(e.clock.pending(), 0, 'no timers leak');
});

test('human disconnects from a bot game: room is cleaned up after the grace period, no endless bot-only game', () => {
  const e = env(); e.hub.connect('A'); e.hub.handle('A', 'room:create', { solo: true });
  e.hub.disconnect('A');
  e.clock.advance(61_000);
  assert.equal(e.hub.rooms.size, 0);
  assert.equal(e.hub.players.size, 0);
  assert.equal(e.clock.pending(), 0);
});

test('bots catch a human who forgot UNO; the human can beat them by pressing UNO in time', () => {
  const C = (id, color, kind, value) => ({ id, color, kind, value });
  const setup = () => {
    const e = env({ botCatchChance: 1, botCatchDelayMs: [2000, 2000] });
    e.hub.connect('A'); e.hub.handle('A', 'room:create', { solo: true });
    const rm = room(e), g = rm.game;
    g.hands.A = [C(9001, 'red', 'number', 1), C(9002, 'red', 'number', 2)];
    g.discard = [C(9000, 'red', 'number', 5)]; g.currentColor = 'red'; g.pending = 0; g.pendingKind = null; g.drawnCardId = null;
    g.turn = g.players.indexOf('A');
    return { e, rm, g };
  };
  let { e, rm, g } = setup();
  assert.ok(e.hub.handle('A', 'game:play', { cardId: 9001 }).ok);
  assert.equal(g.unoVulnerable, 'A');
  e.clock.advance(1900); assert.equal(g.unoVulnerable, 'A', 'humans get a moment to react');
  e.clock.advance(200);
  assert.equal(g.unoVulnerable, null);
  assert.equal(g.hands.A.length, 3, 'caught: +2 cards');
  assert.ok(e.all('A', 'game:event').some((x) => x.type === 'caught'));

  ({ e, rm, g } = setup());
  e.hub.handle('A', 'game:play', { cardId: 9001 });
  assert.ok(e.hub.handle('A', 'game:uno').ok); // human is quick
  e.clock.advance(5000);
  assert.equal(g.hands.A.length, 1);
});
