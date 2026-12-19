import test from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from './hub.js';
import { Chat } from './chat.js';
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
  };
  const inbox = {}; // playerId -> [{event,payload}]
  const hub = new Hub({ send: (id, event, payload) => (inbox[id] ??= []).push({ event, payload }), clock, config });
  const last = (id, event) => [...(inbox[id] ?? [])].reverse().find((m) => m.event === event)?.payload;
  const all = (id, event) => (inbox[id] ?? []).filter((m) => m.event === event).map((m) => m.payload);
  return { hub, clock, inbox, last, all };
}
const join3 = (e) => {
  for (const [id, name] of [['A', 'Ann'], ['B', 'Bob'], ['C', 'Cy']]) e.hub.connect(id, { name });
  const code = e.hub.handle('A', 'room:create', {}).code;
  assert.ok(e.hub.handle('B', 'room:join', { code: code.toLowerCase() }).ok); // case-insensitive
  assert.ok(e.hub.handle('C', 'room:join', { code }).ok);
  return code;
};

test('create/join by code, lobby view, room full & unknown code', () => {
  const e = env();
  const code = join3(e);
  assert.match(code, /^[A-HJ-NP-Z2-9]{5}$/);
  const v = e.last('A', 'room:update');
  assert.equal(v.players.length, 3);
  assert.equal(v.players[0].host, true);
  e.hub.connect('D', { name: 'Di' }); e.hub.connect('E', { name: 'Ed' });
  assert.ok(e.hub.handle('D', 'room:join', { code }).ok);
  assert.equal(e.hub.handle('E', 'room:join', { code }).error, 'ROOM_FULL');
  assert.equal(e.hub.handle('E', 'room:join', { code: 'ZZZZZ' }).error, 'ROOM_NOT_FOUND');
});

test('start requires host, enough players, and everyone ready', () => {
  const e = env();
  e.hub.connect('A'); e.hub.connect('B');
  const code = e.hub.handle('A', 'room:create', {}).code;
  assert.equal(e.hub.handle('A', 'room:start').error, 'NEED_MORE_PLAYERS');
  e.hub.handle('B', 'room:join', { code });
  assert.equal(e.hub.handle('B', 'room:start').error, 'HOST_ONLY');
  assert.equal(e.hub.handle('A', 'room:start').error, 'NOT_ALL_READY');
  e.hub.handle('B', 'room:ready', { ready: true });
  assert.ok(e.hub.handle('A', 'room:start').ok);
  assert.equal(e.last('B', 'room:update').state, 'playing');
});

test('host settings are validated and clear readiness', () => {
  const e = env();
  e.hub.connect('A'); e.hub.connect('B');
  const code = e.hub.handle('A', 'room:create', {}).code;
  e.hub.handle('B', 'room:join', { code }); e.hub.handle('B', 'room:ready', { ready: true });
  assert.equal(e.hub.handle('B', 'room:settings', { stacking: false }).error, 'HOST_ONLY');
  const r = e.hub.handle('A', 'room:settings', { stacking: false, startingHand: 99, turnSeconds: 3, bogus: 1 });
  assert.equal(r.settings.stacking, false);
  assert.equal(r.settings.startingHand, 10);
  assert.equal(r.settings.turnSeconds, 10);
  assert.equal(r.settings.bogus, undefined);
  assert.equal(e.last('A', 'room:update').players.find((p) => p.id === 'B').ready, false);
});

test('clients only ever receive their own hand', () => {
  const e = env(); join3(e);
  e.hub.handle('B', 'room:ready', { ready: true }); e.hub.handle('C', 'room:ready', { ready: true });
  e.hub.handle('A', 'room:start');
  for (const id of ['A', 'B', 'C']) {
    const s = e.last(id, 'game:state');
    assert.equal(s.myHand.length, 7);
    assert.ok(s.players.every((p) => p.cards === 7));
    const json = JSON.stringify(s);
    const others = ['A', 'B', 'C'].filter((x) => x !== id);
    for (const o of others) for (const c of e.hub.rooms.values().next().value.game.hands[o]) {
      assert.ok(!s.myHand.some((m) => m.id === c.id), 'leaked card');
      assert.ok(!json.includes(`"id":${c.id},"color"`) || s.topCard.id === c.id);
    }
  }
});

test('server rejects out-of-turn and illegal moves; legal move advances turn', () => {
  const e = env(); join3(e);
  e.hub.handle('B', 'room:ready', { ready: true }); e.hub.handle('C', 'room:ready', { ready: true });
  e.hub.handle('A', 'room:start');
  const room = e.hub.rooms.values().next().value;
  const cur = R.currentPlayer(room.game);
  const other = ['A', 'B', 'C'].find((x) => x !== cur);
  assert.equal(e.hub.handle(other, 'game:draw').error, 'NOT_YOUR_TURN');
  assert.equal(e.hub.handle(cur, 'game:play', { cardId: 99999 }).error, 'CARD_NOT_IN_HAND');
  const before = room.game.turn;
  const r = e.hub.handle(cur, 'game:draw');
  assert.ok(r.ok);
  assert.ok(e.all(cur, 'game:event').some((x) => x.type === 'draw'));
  assert.ok(room.game.turn !== before || room.game.drawnCardId !== null);
});

test('turn timer auto-plays; disconnected player is auto-played fast; reconnect restores state', () => {
  const e = env(); join3(e);
  e.hub.handle('B', 'room:ready', { ready: true }); e.hub.handle('C', 'room:ready', { ready: true });
  e.hub.handle('A', 'room:settings', { turnSeconds: 10 });
  e.hub.handle('B', 'room:ready', { ready: true }); e.hub.handle('C', 'room:ready', { ready: true });
  e.hub.handle('A', 'room:start');
  const room = e.hub.rooms.values().next().value;
  const first = R.currentPlayer(room.game);
  assert.ok(e.last(first, 'game:state').deadline > e.clock.now());
  e.clock.advance(10_001);
  assert.notEqual(R.currentPlayer(room.game), first, 'timer should have moved the turn');
  assert.ok(e.all('A', 'game:event').some((x) => x.type === 'timeout'));

  const victim = R.currentPlayer(room.game);
  e.hub.disconnect(victim);
  e.clock.advance(2_600);
  assert.notEqual(R.currentPlayer(room.game), victim, 'offline turn auto-played');
  // reconnect within grace
  e.hub.connect(victim);
  assert.equal(e.last(victim, 'room:joined').resumed, true);
  assert.equal(e.last(victim, 'game:state').myHand.length >= 7, true);
  assert.equal(e.hub.players.get(victim).connected, true);
  e.clock.advance(120_000); // grace timer must have been cancelled
  assert.ok(room.members.includes(victim));
});

test('permanent disconnect removes player; last one standing wins by forfeit', () => {
  const e = env(); e.hub.connect('A'); e.hub.connect('B');
  const code = e.hub.handle('A', 'room:create', {}).code;
  e.hub.handle('B', 'room:join', { code }); e.hub.handle('B', 'room:ready', { ready: true });
  e.hub.handle('A', 'room:start');
  e.hub.disconnect('B');
  e.clock.advance(61_000);
  assert.equal(e.last('A', 'room:update').state, 'results');
  assert.equal(e.last('A', 'game:over').winner, 'A');
  assert.ok(e.hub.handle('A', 'room:rematch').ok);
  assert.equal(e.last('A', 'room:update').state, 'lobby');
});

test('full round to a winner, results screen, rematch', () => {
  const e = env({}); join3(e);
  e.hub.handle('B', 'room:ready', { ready: true }); e.hub.handle('C', 'room:ready', { ready: true });
  e.hub.handle('A', 'room:settings', { turnSeconds: 0 });
  e.hub.handle('B', 'room:ready', { ready: true }); e.hub.handle('C', 'room:ready', { ready: true });
  e.hub.handle('A', 'room:start');
  const room = e.hub.rooms.values().next().value;
  for (let i = 0; i < 3000 && room.state === 'playing'; i++) {
    const g = room.game; const p = R.currentPlayer(g);
    const ids = R.playableIds(g, p);
    if (ids.length) e.hub.handle(p, 'game:play', { cardId: ids[0], color: 'red' });
    else if (g.drawnCardId !== null) e.hub.handle(p, 'game:pass');
    else e.hub.handle(p, 'game:draw');
  }
  assert.equal(room.state, 'results');
  const over = e.last('B', 'game:over');
  assert.equal(over.results.length, 3);
  assert.equal(over.results.find((r) => r.id === over.winner).wins, 1);
  assert.equal(e.hub.handle('B', 'room:rematch').error, 'HOST_ONLY');
  assert.ok(e.hub.handle('A', 'room:rematch').ok);
});

test('public matchmaking pairs players and auto-starts', () => {
  const e = env({ publicAutoStartMs: 5000 });
  e.hub.connect('A'); e.hub.connect('B');
  const a = e.hub.handle('A', 'match:find'); const b = e.hub.handle('B', 'match:find');
  assert.equal(a.code, b.code);
  e.clock.advance(5001);
  assert.equal(e.last('A', 'room:update').state, 'playing');
});

test('host leaves in lobby: host migrates; empty room is destroyed', () => {
  const e = env(); e.hub.connect('A'); e.hub.connect('B');
  const code = e.hub.handle('A', 'room:create', {}).code;
  e.hub.handle('B', 'room:join', { code });
  e.hub.handle('A', 'room:leave');
  assert.equal(e.last('B', 'room:update').hostId, 'B');
  e.hub.handle('B', 'room:leave');
  assert.equal(e.hub.rooms.size, 0);
});

// ---------------- chat ----------------
test('chat: broadcast to room in lobby and in game, history on join, system messages', () => {
  const e = env(); join3(e);
  const r = e.hub.handle('A', 'chat:send', { text: '  hello   everyone ' });
  assert.ok(r.ok);
  for (const id of ['A', 'B', 'C']) assert.equal(e.last(id, 'chat:message').text, 'hello everyone');
  e.hub.connect('Z'); const code = e.hub.rooms.keys().next().value;
  e.hub.handle('B', 'chat:quick', { id: 'gg' });
  assert.equal(e.last('C', 'chat:message').quick, true);
  assert.equal(e.hub.handle('B', 'chat:quick', { id: 'nope' }).error, 'BAD_QUICK_MESSAGE');
  // chat still works mid-game
  e.hub.handle('B', 'room:ready', { ready: true }); e.hub.handle('C', 'room:ready', { ready: true });
  e.hub.handle('A', 'room:start');
  e.clock.advance(1000);
  assert.ok(e.hub.handle('C', 'chat:send', { text: 'gl hf' }).ok);
  assert.equal(e.last('A', 'chat:message').name, 'Cy');
  // a late joiner (after round) gets history
  e.hub.handle('Z', 'room:join', { code }); // game in progress
  assert.ok(e.last('A', 'chat:history').length >= 3);
});

test('chat: validation, length, rate limit, spam mute, duplicate, filter', () => {
  let t = 0; const c = new Chat({ now: () => t });
  const p = { id: 'x', name: 'X' };
  assert.equal(c.post(p, '   ').error, 'EMPTY');
  assert.equal(c.post(p, 'a'.repeat(201)).error, 'TOO_LONG');
  assert.equal(c.post(p, 'hi\u202e\u0000 there').message.text, 'hi there');
  t += 600; assert.equal(c.post(p, 'You are a f.u.c.k b1tch').message.text.includes('fuck'), false);
  t += 600; assert.equal(c.post(p, 'Scunthorpe class assignment').message.text, 'Scunthorpe class assignment');
  t += 600; assert.ok(c.post(p, 'one').ok);
  t += 100; assert.equal(c.post(p, 'too fast').error, 'RATE_LIMITED');
  t += 600; assert.equal(c.post(p, 'one').error, 'DUPLICATE');
  t += 600; assert.ok(c.post(p, 'two').ok);
  // burst limit: 5 per 8s
  const q = { id: 'q', name: 'Q' }; let res = [];
  for (let i = 0; i < 8; i++) { t += 520; res.push(c.post(q, 'm' + i)); }
  assert.ok(res.slice(0, 5).every((r) => r.ok));
  assert.equal(res[5].error, 'RATE_LIMITED');
  // three strikes => mute
  t += 520; c.post(q, 'x1'); t += 100; c.post(q, 'x2');
  const m = c.post(q, 'x3'); assert.equal(m.error, 'MUTED');
  t += 31_000; assert.ok(c.post(q, 'back').ok);
});

test('chat: reports, self-report, dedupe, auto-mute after 3 distinct reporters', () => {
  let t = 0; const seen = [];
  const c = new Chat({ now: () => t, onReport: (r) => seen.push(r) });
  const bad = { id: 'bad', name: 'Bad' };
  const ids = [];
  for (let i = 0; i < 3; i++) { t += 1000; ids.push(c.post(bad, 'msg ' + i).message.id); }
  assert.equal(c.report('bad', ids[0]).error, 'CANNOT_REPORT_SELF');
  assert.equal(c.report('r1', 9999).error, 'NO_SUCH_MESSAGE');
  assert.ok(c.report('r1', ids[0], 'abuse').ok);
  assert.equal(c.report('r1', ids[0]).error, 'ALREADY_REPORTED');
  assert.equal(c.report('r2', ids[1]).muted, false);
  assert.equal(c.report('r3', ids[2]).muted, true);
  assert.equal(c.post(bad, 'still here?').error, 'MUTED');
  assert.equal(seen.length, 3);
  t += 5 * 60_000 + 1; assert.ok(c.post(bad, 'sorry').ok);
});
