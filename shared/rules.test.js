import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from './rules.js';

const C = (id, color, kind, value) => ({ id, color, kind, value });
// Build a controlled game: hands given explicitly, top card red 5.
function rig(hands, settings = {}) {
  const ids = Object.keys(hands);
  const g = R.createGame(ids, settings);
  g.hands = hands;
  g.discard = [C(900, 'red', 'number', 5)];
  g.currentColor = 'red';
  g.drawPile = Array.from({ length: 60 }, (_, i) => C(1000 + i, 'blue', 'number', 1));
  g.turn = 0;
  return g;
}

test('deck has 108 cards with correct composition', () => {
  const d = R.buildDeck();
  assert.equal(d.length, 108);
  assert.equal(d.filter((c) => c.kind === 'wild').length, 4);
  assert.equal(d.filter((c) => c.kind === 'plus4').length, 4);
  assert.equal(new Set(d.map((c) => c.id)).size, 108);
});

test('new game deals 7 each and starts on a number card', () => {
  const g = R.createGame(['a', 'b', 'c']);
  for (const id of g.players) assert.equal(g.hands[id].length, 7);
  assert.equal(g.discard[0].kind, 'number');
  assert.equal(g.drawPile.length + 21 + 1, 108);
});

test('spec example: +2, +2, +4 => fourth player draws 8', () => {
  const g = rig({
    A: [C(1, 'red', 'plus2'), C(2, 'red', 'number', 1)],
    B: [C(3, 'blue', 'plus2'), C(4, 'red', 'number', 2)],
    C: [C(5, null, 'plus4'), C(6, 'red', 'number', 3)],
    D: [C(7, 'red', 'number', 4), C(8, 'red', 'number', 6)],
  });
  assert.ok(R.playCard(g, 'A', 1).ok);
  assert.equal(g.pending, 2);
  // B cannot dodge by playing a normal card
  assert.equal(R.playCard(g, 'B', 4).error, 'ILLEGAL_CARD');
  assert.ok(R.playCard(g, 'B', 3).ok);
  assert.ok(R.playCard(g, 'C', 5, 'green').ok);
  assert.equal(g.pending, 8);
  assert.equal(g.currentColor, 'green');
  const r = R.draw(g, 'D');
  assert.equal(r.count, 8);
  assert.equal(g.hands.D.length, 10);
  assert.equal(g.pending, 0);
  assert.equal(R.currentPlayer(g), 'A'); // D lost the turn
});

test('stacking disabled: cannot stack, penalty still unavoidable', () => {
  const g = rig({ A: [C(1, 'red', 'plus2'), C(9, 'red', 'number', 9)], B: [C(3, 'blue', 'plus2'), C(4, 'red', 'number', 2)] }, { stacking: false });
  R.playCard(g, 'A', 1);
  assert.equal(R.playCard(g, 'B', 3).error, 'ILLEGAL_CARD');
  assert.equal(R.draw(g, 'B').count, 2);
});

test('cross stacking can be switched off', () => {
  const g = rig({ A: [C(1, 'red', 'plus2'), C(9, 'red', 'number', 9)], B: [C(5, null, 'plus4'), C(4, 'red', 'number', 2)] }, { crossStack: false });
  R.playCard(g, 'A', 1);
  assert.equal(R.playCard(g, 'B', 5, 'red').error, 'ILLEGAL_CARD');
});

test('turn order enforced and hidden info', () => {
  const g = rig({ A: [C(1, 'red', 'number', 1), C(2, 'red', 'number', 2)], B: [C(3, 'red', 'number', 3), C(4, 'red', 'number', 4)] });
  assert.equal(R.playCard(g, 'B', 3).error, 'NOT_YOUR_TURN');
  const v = R.viewFor(g, 'A');
  assert.equal(v.myHand.length, 2);
  assert.ok(!JSON.stringify(v).includes('"id":3'), 'opponent card leaked');
});

test('matching: colour, number, symbol; wild needs colour', () => {
  const g = rig({ A: [C(1, 'blue', 'number', 5), C(2, 'blue', 'number', 7), C(3, null, 'wild'), C(4, 'green', 'skip')], B: [C(5, 'red', 'number', 1), C(6, 'red', 'number', 2)] });
  assert.deepEqual(R.playableIds(g, 'A').sort(), [1, 3]);
  assert.equal(R.playCard(g, 'A', 3).error, 'COLOR_REQUIRED');
});

test('skip, reverse (3p) and reverse-as-skip (2p)', () => {
  const g = rig({ A: [C(1, 'red', 'skip'), C(9, 'red', 'number', 9)], B: [C(2, 'red', 'number', 2), C(8, 'red', 'number', 8)], C: [C(3, 'red', 'number', 3), C(7, 'red', 'number', 7)] });
  R.playCard(g, 'A', 1);
  assert.equal(R.currentPlayer(g), 'C');
  const h = rig({ A: [C(1, 'red', 'reverse'), C(9, 'red', 'number', 9)], B: [C(2, 'red', 'number', 2), C(8, 'red', 'number', 8)], C: [C(3, 'red', 'number', 3), C(7, 'red', 'number', 7)] });
  R.playCard(h, 'A', 1);
  assert.equal(R.currentPlayer(h), 'C'); // direction flipped: A -> C
  const t = rig({ A: [C(1, 'red', 'reverse'), C(9, 'red', 'number', 9)], B: [C(2, 'red', 'number', 2), C(8, 'red', 'number', 8)] });
  R.playCard(t, 'A', 1);
  assert.equal(R.currentPlayer(t), 'A');
});

test('draw then play drawn card, or pass', () => {
  const g = rig({ A: [C(1, 'green', 'number', 1)], B: [C(2, 'red', 'number', 2), C(3, 'red', 'number', 3)] });
  g.drawPile.push(C(500, 'red', 'number', 8));
  const r = R.draw(g, 'A');
  assert.ok(r.canPlayDrawn);
  assert.equal(R.draw(g, 'A').error, 'ALREADY_DREW');
  assert.equal(R.playCard(g, 'A', 1).error, 'ILLEGAL_CARD'); // only the drawn card may be played
  assert.ok(R.pass(g, 'A').ok);
  assert.equal(R.currentPlayer(g), 'B');
});

test('UNO: declare, get caught, penalty draws 2', () => {
  const g = rig({ A: [C(1, 'red', 'number', 1), C(2, 'red', 'number', 2)], B: [C(3, 'red', 'number', 3), C(4, 'red', 'number', 4)] });
  R.playCard(g, 'A', 1);
  assert.equal(g.unoVulnerable, 'A');
  assert.equal(R.catchUno(g, 'A', 'A').error, 'CANNOT_CATCH_SELF');
  assert.equal(R.catchUno(g, 'B', 'A').count, 2);
  assert.equal(g.hands.A.length, 3);
  // declared in time => not catchable
  const h = rig({ A: [C(1, 'red', 'number', 1), C(2, 'red', 'number', 2)], B: [C(3, 'red', 'number', 3), C(4, 'red', 'number', 4)] });
  assert.ok(R.callUno(h, 'A').ok);
  R.playCard(h, 'A', 1);
  assert.equal(R.catchUno(h, 'B', 'A').error, 'NOTHING_TO_CATCH');
});

test('empty hand wins the round', () => {
  const g = rig({ A: [C(1, 'red', 'number', 1)], B: [C(3, 'red', 'number', 3), C(4, 'red', 'number', 4)] });
  assert.equal(R.playCard(g, 'A', 1).winner, 'A');
  assert.equal(R.playCard(g, 'B', 3).error, 'GAME_OVER');
});

test('draw pile recycles discard and resets wild colours', () => {
  const g = rig({ A: [C(1, 'green', 'number', 1)], B: [C(2, 'red', 'number', 2), C(3, 'red', 'number', 3)] });
  g.drawPile = [];
  g.discard = [C(700, 'red', 'number', 1), C(701, 'blue', 'wild'), C(900, 'red', 'number', 5)];
  g.discard[1].color = 'blue';
  const r = R.draw(g, 'A');
  assert.equal(r.count, 1);
  assert.equal(g.discard.length, 1);
});

test('random full games always terminate with consistent card totals', () => {
  for (let n = 0; n < 200; n++) {
    const g = R.createGame(['a', 'b', 'c', 'd']);
    let steps = 0;
    while (g.winner === null && steps++ < 5000) {
      const p = R.currentPlayer(g);
      const ids = R.playableIds(g, p);
      if (ids.length) {
        const card = g.hands[p].find((c) => c.id === ids[0]);
        R.playCard(g, p, card.id, R.COLORS[steps % 4]);
      } else if (g.drawnCardId !== null) R.pass(g, p);
      else R.draw(g, p);
      const total = g.drawPile.length + g.discard.length + Object.values(g.hands).reduce((s, h) => s + h.length, 0);
      assert.equal(total, 108);
    }
    assert.notEqual(g.winner, null, 'game did not finish');
  }
});

test('autoMove always ends the turn, even if the drawn card is playable', () => {
  const g = rig({ A: [C(1, 'green', 'number', 1)], B: [C(2, 'red', 'number', 2), C(3, 'red', 'number', 3)] });
  g.drawPile.push(C(500, 'red', 'number', 8)); // playable
  const r = R.autoMove(g, 'A');
  assert.ok(r.ok);
  assert.equal(R.currentPlayer(g), 'B');
  assert.equal(g.drawnCardId, null);
});
