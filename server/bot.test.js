import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../shared/rules.js';
import { chooseMove } from './bot.js';

const C = (id, color, kind, value) => ({ id, color, kind, value });
function rig(hands, top = C(900, 'red', 'number', 5)) {
  const ids = Object.keys(hands); const g = R.createGame(ids);
  g.hands = hands; g.discard = [top]; g.currentColor = top.color;
  g.drawPile = Array.from({ length: 40 }, (_, i) => C(1000 + i, 'blue', 'number', 1)); g.turn = 0;
  return g;
}

test('bot draws when it has nothing, passes after drawing an unplayable card', () => {
  const g = rig({ A: [C(1, 'green', 'number', 1), C(2, 'green', 'number', 2)], B: [C(3, 'red', 'number', 3), C(4, 'red', 'number', 4)] });
  assert.equal(chooseMove(g, 'A').action, 'draw');
  g.drawnCardId = 1; // drew card 1 but it cannot be played
  assert.equal(chooseMove(g, 'A').action, 'pass');
});

test('bot stacks a +2 before spending a +4, and obeys pending penalties', () => {
  const g = rig({ A: [C(1, null, 'plus4'), C(2, 'blue', 'plus2'), C(3, 'red', 'number', 9)], B: [C(5, 'red', 'number', 1), C(6, 'red', 'number', 2), C(7, 'red', 'number', 3)] });
  g.pending = 2; g.pendingKind = 'plus2';
  for (let i = 0; i < 20; i++) assert.equal(chooseMove(g, 'A').cardId, 2);
  g.settings.stacking = false;
  assert.equal(chooseMove(g, 'A').action, 'draw');
});

test('bot picks the colour it holds most of, and only plays legal cards', () => {
  const g = rig({ A: [C(1, null, 'wild'), C(2, 'green', 'number', 1), C(3, 'green', 'number', 2), C(4, 'blue', 'number', 3)], B: [C(5, 'red', 'number', 1), C(6, 'red', 'number', 2), C(7, 'red', 'number', 3)] });
  const m = chooseMove(g, 'A');
  assert.equal(m.cardId, 1); assert.equal(m.color, 'green');
  assert.ok(R.playCard(g, 'A', m.cardId, m.color).ok);
});

test('bot declares UNO with two cards (unless it forgets) and never peeks at opponents', () => {
  const g = rig({ A: [C(1, 'red', 'number', 1), C(2, 'red', 'number', 2)], B: [C(5, 'red', 'number', 1), C(6, 'red', 'number', 2)] });
  assert.equal(chooseMove(g, 'A', () => 0.99).uno, true);
  assert.equal(chooseMove(g, 'A', () => 0.01).uno, false); // forgot
  assert.equal(chooseMove(g, 'A', Math.random, { forgetUno: 0 }).uno, true);
  // all information comes from viewFor: opponents' hands are not in it
  assert.ok(!JSON.stringify(R.viewFor(g, 'A')).includes('"id":5'));
});

test('bots playing against each other always finish legal games', () => {
  for (let n = 0; n < 150; n++) {
    const g = R.createGame(['a', 'b', 'c', 'd']); let steps = 0;
    while (g.winner === null && steps++ < 4000) {
      const p = R.currentPlayer(g); const m = chooseMove(g, p);
      let r;
      if (m.action === 'play') { if (m.uno) R.callUno(g, p); r = R.playCard(g, p, m.cardId, m.color); }
      else r = m.action === 'pass' ? R.pass(g, p) : R.draw(g, p);
      assert.ok(r.ok, `illegal bot move: ${JSON.stringify(m)} -> ${r.error}`);
    }
    assert.notEqual(g.winner, null);
  }
});
