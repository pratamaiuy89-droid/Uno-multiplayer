// ColorClash rules engine. Pure functions over a plain-object state, so the same
// code runs on the server (authoritative) and in tests. No I/O, no timers.

export const COLORS = ['red', 'blue', 'green', 'yellow'];

export const DEFAULT_SETTINGS = {
  stacking: true,        // master switch
  plus2OnPlus2: true,
  plus4OnPlus4: true,
  crossStack: true,      // +2 on +4 and +4 on +2
  strictWild4: false,    // classic rule: +4 only if no card of current color
  drawThenPlay: true,    // after drawing, may play that card
  startingHand: 7,
  turnSeconds: 30,       // 0 = no timer (enforced by the server layer)
};

export function buildDeck() {
  const deck = [];
  let n = 0;
  const add = (color, kind, value) => deck.push({ id: n++, color, kind, value });
  for (const c of COLORS) {
    add(c, 'number', 0);
    for (let v = 1; v <= 9; v++) { add(c, 'number', v); add(c, 'number', v); }
    for (const k of ['skip', 'reverse', 'plus2']) { add(c, k); add(c, k); }
  }
  for (let i = 0; i < 4; i++) { add(null, 'wild'); add(null, 'plus4'); }
  return deck; // 108 cards
}

export function shuffle(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const err = (code) => ({ ok: false, error: code });
const ok = (extra = {}) => ({ ok: true, ...extra });

export function createGame(playerIds, settings = {}, rng = Math.random) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const deck = shuffle(buildDeck(), rng);
  const hands = {};
  for (const id of playerIds) hands[id] = [];
  for (let i = 0; i < s.startingHand; i++) for (const id of playerIds) hands[id].push(deck.pop());

  // First discard must be a plain number card.
  let idx = deck.findIndex((c) => c.kind === 'number');
  const first = deck.splice(idx, 1)[0];

  return {
    settings: s,
    players: [...playerIds],
    hands,
    drawPile: deck,
    discard: [first],
    currentColor: first.color,
    direction: 1,
    turn: 0,
    pending: 0,            // accumulated draw penalty
    pendingKind: null,     // 'plus2' | 'plus4' | null
    drawnCardId: null,     // card drawn this turn that may still be played
    unoCalled: {},         // playerId -> true when declared
    unoVulnerable: null,   // playerId who has 1 card and has not declared
    winner: null,
    log: [],
  };
}

export const currentPlayer = (g) => g.players[g.turn];
const top = (g) => g.discard[g.discard.length - 1];

function nextIndex(g, from = g.turn, steps = 1) {
  const n = g.players.length;
  return (((from + g.direction * steps) % n) + n) % n;
}

function refill(g, rng = Math.random) {
  if (g.drawPile.length > 0) return;
  const keep = g.discard.pop();
  const recycled = g.discard.map((c) => (c.kind === 'wild' || c.kind === 'plus4' ? { ...c, color: null } : c));
  g.discard = [keep];
  g.drawPile = shuffle(recycled, rng);
}

function drawCards(g, playerId, count, rng) {
  const drawn = [];
  for (let i = 0; i < count; i++) {
    refill(g, rng);
    if (g.drawPile.length === 0) break; // every card is in hands; nothing more to give
    const c = g.drawPile.pop();
    g.hands[playerId].push(c);
    drawn.push(c);
  }
  if (g.hands[playerId].length > 1 && g.unoVulnerable === playerId) g.unoVulnerable = null;
  delete g.unoCalled[playerId];
  return drawn;
}

// Can `card` be stacked on the current pending penalty?
function canStack(g, card) {
  const st = g.settings;
  if (!st.stacking || g.pending === 0) return false;
  if (g.pendingKind === 'plus2') {
    if (card.kind === 'plus2') return st.plus2OnPlus2;
    if (card.kind === 'plus4') return st.crossStack;
  }
  if (g.pendingKind === 'plus4') {
    if (card.kind === 'plus4') return st.plus4OnPlus4;
    if (card.kind === 'plus2') return st.crossStack;
  }
  return false;
}

export function isPlayable(g, playerId, card) {
  if (g.winner !== null) return false;
  if (currentPlayer(g) !== playerId) return false;
  if (g.drawnCardId !== null && card.id !== g.drawnCardId) return false;
  if (g.pending > 0) return canStack(g, card);
  if (card.kind === 'wild') return true;
  if (card.kind === 'plus4') {
    if (!g.settings.strictWild4) return true;
    return !g.hands[playerId].some((c) => c.color === g.currentColor);
  }
  const t = top(g);
  return card.color === g.currentColor || (card.kind === t.kind && (card.kind !== 'number' || card.value === t.value));
}

export function playableIds(g, playerId) {
  return g.hands[playerId].filter((c) => isPlayable(g, playerId, c)).map((c) => c.id);
}

export function playCard(g, playerId, cardId, chosenColor = null, rng = Math.random) {
  if (g.winner !== null) return err('GAME_OVER');
  if (currentPlayer(g) !== playerId) return err('NOT_YOUR_TURN');
  const hand = g.hands[playerId];
  const i = hand.findIndex((c) => c.id === cardId);
  if (i < 0) return err('CARD_NOT_IN_HAND');
  const card = hand[i];
  if (!isPlayable(g, playerId, card)) return err('ILLEGAL_CARD');
  const wildish = card.kind === 'wild' || card.kind === 'plus4';
  if (wildish && !COLORS.includes(chosenColor)) return err('COLOR_REQUIRED');

  hand.splice(i, 1);
  g.discard.push(card);
  g.currentColor = wildish ? chosenColor : card.color;
  g.drawnCardId = null;

  let skipped = null;
  switch (card.kind) {
    case 'reverse':
      if (g.players.length === 2) skipped = nextIndex(g); // acts as skip with 2 players
      else g.direction *= -1;
      break;
    case 'skip':
      skipped = nextIndex(g);
      break;
    case 'plus2':
      g.pending += 2; g.pendingKind = 'plus2';
      break;
    case 'plus4':
      g.pending += 4; g.pendingKind = 'plus4';
      break;
  }

  // UNO bookkeeping
  if (hand.length === 1) g.unoVulnerable = g.unoCalled[playerId] ? null : playerId;
  else if (g.unoVulnerable === playerId) g.unoVulnerable = null;

  if (hand.length === 0) {
    g.winner = playerId;
    return ok({ winner: playerId });
  }

  g.turn = nextIndex(g);
  if (skipped !== null) g.turn = nextIndex(g);
  return ok({ skippedPlayer: skipped === null ? null : g.players[skipped] });
}

// Draw: either take the pending penalty (turn ends) or draw one card.
export function draw(g, playerId, rng = Math.random) {
  if (g.winner !== null) return err('GAME_OVER');
  if (currentPlayer(g) !== playerId) return err('NOT_YOUR_TURN');
  if (g.drawnCardId !== null) return err('ALREADY_DREW');

  if (g.pending > 0) {
    const cards = drawCards(g, playerId, g.pending, rng);
    const count = g.pending;
    g.pending = 0; g.pendingKind = null;
    g.turn = nextIndex(g); // penalised player loses their turn
    return ok({ drawn: cards, count, endedTurn: true });
  }

  const cards = drawCards(g, playerId, 1, rng);
  const c = cards[0];
  if (c && g.settings.drawThenPlay && isPlayable({ ...g, drawnCardId: null }, playerId, c)) {
    g.drawnCardId = c.id; // may play it or pass
    return ok({ drawn: cards, count: 1, endedTurn: false, canPlayDrawn: true });
  }
  g.turn = nextIndex(g);
  return ok({ drawn: cards, count: cards.length, endedTurn: true });
}

export function pass(g, playerId) {
  if (currentPlayer(g) !== playerId) return err('NOT_YOUR_TURN');
  if (g.drawnCardId === null) return err('MUST_DRAW_FIRST');
  g.drawnCardId = null;
  g.turn = nextIndex(g);
  return ok();
}

export function callUno(g, playerId) {
  const h = g.hands[playerId];
  if (!h) return err('NO_SUCH_PLAYER');
  // Valid when you hold 1 card, or 2 cards on your own turn (declare before playing down to 1).
  const eligible = h.length === 1 || (h.length === 2 && currentPlayer(g) === playerId);
  if (!eligible) return err('NOT_ELIGIBLE');
  g.unoCalled[playerId] = true;
  if (g.unoVulnerable === playerId) g.unoVulnerable = null;
  return ok();
}

// Anyone else may catch a player who has 1 card and never declared. Penalty: draw 2.
export function catchUno(g, catcherId, targetId, rng = Math.random) {
  if (catcherId === targetId) return err('CANNOT_CATCH_SELF');
  if (g.unoVulnerable !== targetId || g.hands[targetId].length !== 1) return err('NOTHING_TO_CATCH');
  g.unoVulnerable = null;
  const cards = drawCards(g, targetId, 2, rng);
  return ok({ penalised: targetId, count: cards.length });
}

// Used by the server when the turn timer expires: do the least harmful legal thing.
export function autoMove(g, playerId, rng = Math.random) {
  if (g.drawnCardId !== null) return pass(g, playerId);
  const r = draw(g, playerId, rng);
  // A timed-out turn always ends: if the drawn card was playable, the player forfeits playing it.
  if (r.ok && g.drawnCardId !== null) { pass(g, playerId); r.endedTurn = true; r.canPlayDrawn = false; }
  return r;
}

// What a given viewer is allowed to see. Opponents' cards are never serialised.
export function viewFor(g, viewerId) {
  return {
    settings: g.settings,
    players: g.players.map((id) => ({ id, cards: g.hands[id].length, uno: !!g.unoCalled[id] })),
    myHand: g.hands[viewerId] || [],
    playable: playableIds(g, viewerId),
    topCard: top(g),
    currentColor: g.currentColor,
    direction: g.direction,
    turn: currentPlayer(g),
    pending: g.pending,
    pendingKind: g.pendingKind,
    drawnCardId: currentPlayer(g) === viewerId ? g.drawnCardId : null,
    drawPileCount: g.drawPile.length,
    unoVulnerable: g.unoVulnerable,
    winner: g.winner,
  };
}

// A player permanently leaves mid-round. Their cards go back under the draw pile.
// If one player remains, they win by forfeit.
export function removePlayer(g, playerId) {
  const idx = g.players.indexOf(playerId);
  if (idx < 0) return err('NO_SUCH_PLAYER');
  const wasCurrent = idx === g.turn;
  const nextId = wasCurrent ? g.players[nextIndex(g)] : g.players[g.turn];
  const cards = g.hands[playerId].map((c) => (c.kind === 'wild' || c.kind === 'plus4' ? { ...c, color: null } : c));
  g.drawPile.unshift(...cards);
  delete g.hands[playerId];
  delete g.unoCalled[playerId];
  if (g.unoVulnerable === playerId) g.unoVulnerable = null;
  g.players.splice(idx, 1);
  if (wasCurrent) g.drawnCardId = null;
  if (g.players.length === 1) { g.winner = g.players[0]; return ok({ winner: g.winner, wasCurrent }); }
  g.turn = g.players.indexOf(nextId);
  return ok({ wasCurrent });
}
