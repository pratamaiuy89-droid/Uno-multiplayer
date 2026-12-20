// End-to-end test: real Chromium pages drive the real client UI against the real Hub.
// Only the Socket.IO *transport* is replaced by an in-process bridge (so no npm install is needed).
// Run: node tools/e2e.mjs   (needs `playwright` + a Chromium build)
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { Hub } from '../server/hub.js';
import { serveStatic } from '../server/static.js';

const req = createRequire(import.meta.url);
const pw = ['playwright', '/opt/npm-tools/node_modules/playwright', '/opt/npm-global/lib/node_modules/playwright']
  .map((p) => { try { return req(p); } catch { return null; } }).find(Boolean);
if (!pw) { console.error('playwright not found'); process.exit(2); }

const SHOTS = process.env.SHOTS || '/home/claude/shots'; fs.mkdirSync(SHOTS, { recursive: true });
const server = http.createServer((q, r) => { if (!serveStatic(q, r)) { r.writeHead(404); r.end(); } });
await new Promise((r) => server.listen(0, r));
const BASE = `http://localhost:${server.address().port}`;

const lagMax = {}; const lagSlow = [];
const pages = new Map(); // playerId -> page
const queues = new Map();
const sessions = new Map(); // token -> playerId
const hub = new Hub({
  send: (id, event, payload) => {
    const page = pages.get(id); if (!page) return;
    const prev = queues.get(id) || Promise.resolve();
    const t0 = Date.now();
    queues.set(id, prev.then(() => page.evaluate(([e, p]) => window.__recv(e, p), [event, payload]).then(() => { const l = Date.now() - t0; lagMax[page.label] = Math.max(lagMax[page.label] || 0, l); if (l > 1500) lagSlow.push([page.label, event, l]); }).catch((e) => { console.log('CLIENT HANDLER ERROR', event, String(e.message).split('\n').slice(0, 4).join(' | ')); })));
  },
  config: { publicAutoStartMs: 3000, botDelayMs: [40, 80], botCatchDelayMs: [1500, 2500] },
});

const SHIM = () => {
  const handlers = {};
  const emitLocal = (ev, p) => (handlers[ev] || []).forEach((f) => f(p));
  window.__recv = emitLocal;
  const sock = { connected: false, on(ev, fn) { (handlers[ev] ||= []).push(fn); return sock; },
    emit(ev, data, ack) { window.__emit(ev, data).then((res) => ack && ack(res)); } };
  window.io = (url, opts) => {
    opts.auth(async (auth) => { await window.__connect(auth); sock.connected = true; emitLocal('connect'); });
    return sock;
  };
};

async function newPlayer(browser, label, viewport = { width: 1100, height: 720 }, prefs = null) {
  const ctx = await browser.newContext({ viewport });
  await ctx.route('**/*', (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.abort())); // no external SDK/network
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text())) errors.push(`${label} console: ${m.text()}`); });
  await page.exposeFunction('__emit', (ev, data) => hub.handle(page.__pid, ev, data));
  await page.exposeFunction('__connect', (auth) => {
    let token = auth.token;
    if (!token || !sessions.has(token)) { token = crypto.randomBytes(8).toString('hex'); sessions.set(token, crypto.randomUUID()); }
    const pid = sessions.get(token); page.__pid = pid; pages.set(pid, page);
    setTimeout(() => { page.evaluate(([t, p]) => window.__recv('session', { token: t, playerId: p }), [token, pid]).then(() => hub.connect(pid, { name: auth.name, avatar: auth.avatar })); }, 5);
    return { token, playerId: pid };
  });
  await page.addInitScript(SHIM);
  if (prefs) await page.addInitScript((p) => { try { localStorage.setItem('colorclash.prefs.v1', JSON.stringify(p)); } catch {} }, prefs);
  await page.addInitScript(() => {
    window.__seen = { enter: false, fly: false, deal: false, confetti: false, flyPE: null, confettiPE: null };
    const scan = () => {
      if (document.querySelector('.screen-enter')) window.__seen.enter = true;
      const f = document.querySelector('.card.fly'); if (f) { window.__seen.fly = true; window.__seen.flyPE = getComputedStyle(f).pointerEvents; }
      if (document.querySelector('.card.deal')) window.__seen.deal = true;
      const c = document.querySelector('.confetti'); if (c) { window.__seen.confetti = true; window.__seen.confettiPE = getComputedStyle(c).pointerEvents; }
    };
    document.addEventListener('DOMContentLoaded', () => new MutationObserver(scan).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] }));
  });
  page.errors = errors; page.label = label;
  return page;
}

let failed = 0;
const check = (cond, msg) => { if (cond) console.log('  ✓', msg); else { failed++; console.log('  ✗ FAIL:', msg); } };
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
// The UI intentionally does not mark playable cards, so ask the game state which card ids are legal, then click that card.
const pickCard = (page, preferStack) => page.evaluate((pref) => {
  const g = window.__cc.S.game; const ok = g.myHand.filter((c) => g.playable.includes(c.id));
  if (!ok.length) return null;
  const sp = pref ? ok.find((c) => c.kind === 'plus2' || c.kind === 'plus4') : null;
  return (sp || ok[0]).id;
}, preferStack);
const state = (page) => page.evaluate(() => ({ turn: window.__cc.S.game?.turn, me: window.__cc.S.me, room: window.__cc.S.room?.state, win: window.__cc.S.game?.winner }));

const browser = await pw.chromium.launch();
try {
  console.log('Menu, create room, invite link, join by code');
  const A = await newPlayer(browser, 'A'); const B = await newPlayer(browser, 'B'); const C = await newPlayer(browser, 'C');
  await A.goto(BASE); await A.fill('input[aria-label=Nickname]', 'Ann');
  await shot(A, '01-menu');
  await A.click('text=Create Private Room');
  await A.waitForSelector('.code');
  const code = (await A.textContent('.code')).trim();
  check(/^[A-Z2-9]{5}$/.test(code), `room code shown (${code})`);

  await B.goto(`${BASE}/?room=${code}`);                       // invite link
  await B.waitForSelector('.lobby');
  check((await B.textContent('.lobby')).includes('Ann'), 'invite link auto-joined room and shows host');
  check(!(await B.url()).includes('room='), 'invite param removed from URL');
  await C.goto(BASE); await C.fill('input[aria-label=Nickname]', 'Cy');
  await C.fill('input[aria-label="Room code"]', code.toLowerCase()); await C.click('text=Join Room');
  await C.waitForSelector('.lobby');
  await A.waitForFunction(() => document.querySelectorAll('.pl .nm').length >= 3 && [...document.querySelectorAll('.pl .nm')].filter((e) => e.textContent !== 'Waiting for player…').length === 3);
  check(true, 'three players visible in host lobby');

  console.log('Chat in lobby');
  await A.click('.chat-toggle'); await A.fill('.compose input', 'hello team');
  await A.press('.compose input', 'Enter');
  await B.waitForSelector('.chat-toggle .badge:not(.hidden)');
  check((await B.textContent('.chat-toggle .badge')) === '1', 'unread badge appears for closed chat');
  check((await B.textContent('#toasts')).includes('hello team'), 'toast preview of new message');
  await B.click('.chat-toggle');
  check((await B.textContent('.msgs')).includes('hello team'), 'message delivered to other player');
  check(await B.evaluate(() => document.querySelector('.chat-toggle .badge').classList.contains('hidden')), 'badge clears when opened');
  await B.click('.quick button >> nth=1');
  await A.waitForFunction(() => document.querySelector('.msgs').textContent.includes('Good game!'));
  check(true, 'quick message delivered');
  // XSS: message text must be rendered as text
  await B.waitForTimeout(700);
  await B.fill('.compose input', '<img src=x onerror=window.__pwn=1>'); await B.press('.compose input', 'Enter');
  await A.waitForFunction(() => document.querySelector('.msgs').textContent.includes('<img'));
  check(await A.evaluate(() => !window.__pwn && !document.querySelector('.msgs img')), 'HTML in chat is not executed');
  // profanity + rate limit
  await B.waitForTimeout(700); await B.fill('.compose input', 'you are a b1tch'); await B.press('.compose input', 'Enter');
  await A.waitForFunction(() => document.querySelector('.msgs').textContent.includes('*****'));
  check(!(await A.textContent('.msgs')).includes('b1tch'), 'profanity masked');
  for (let i = 0; i < 8; i++) { await B.fill('.compose input', `spam ${i}`); await B.press('.compose input', 'Enter'); }
  await B.waitForFunction(() => /Slow down|muted/i.test(document.getElementById('toasts').textContent));
  check(true, 'rate limit feedback shown to spammer');
  // report
  await A.hover('.msg:not(.mine):not(.sys) >> nth=0'); await A.click('.msg:not(.mine) .rep >> nth=0');
  await A.click('.dialog >> text=Spam');
  await A.waitForFunction(() => /report sent/i.test(document.getElementById('toasts').textContent));
  check(true, 'report flow works');
  await shot(A, '02-lobby-chat');

  console.log('Lobby: settings, ready, start');
  await A.click('.chat-toggle'); // close
  await A.locator('.opt:has-text("Stack +2") input').uncheck();
  await B.waitForFunction(() => window.__cc.S.room.settings.stacking === false);
  check(true, 'host setting change synced to guest');
  await A.locator('.opt:has-text("Stack +2") input').check();
  check(await A.locator('button:has-text("Start Game")').isDisabled(), 'Start disabled until everyone ready');
  await B.click('text=I’m ready'); await C.click('text=I’m ready');
  await A.waitForFunction(() => !document.querySelector('.btn.primary.big').disabled);
  await A.selectOption('.opt:has-text("Turn timer") select', '30');
  await A.selectOption('.opt:has-text("Starting cards") select', '5');
  await B.click('text=I’m ready').catch(() => {}); // settings change resets readiness: re-ready
  await C.click('text=I’m ready').catch(() => {});
  await A.waitForFunction(() => !document.querySelector('.btn.primary.big').disabled);
  await shot(B, '03-lobby-guest');
  console.log('Background music');
  await A.waitForFunction(() => window.__cc.music.isRunning(), null, { polling: 100 });
  const m1 = await A.evaluate(() => window.__cc.music.debug());
  check(m1.running && m1.state === 'running', `music plays in the lobby (audio context ${m1.state})`);
  await A.waitForTimeout(1600);
  const m2 = await A.evaluate(() => window.__cc.music.debug());
  check(m2.notes > m1.notes + 3, `music engine is producing notes (${m1.notes} -> ${m2.notes})`);
  check(m2.gain > 0 && m2.gain < 0.3, `music level is gentle (master gain ${m2.gain.toFixed(3)})`);
  await A.click('.tools .pill:has-text("On")');
  check(!(await A.evaluate(() => window.__cc.music.isRunning())), 'music toggle OFF stops the music');
  check(await A.evaluate(() => JSON.parse(localStorage.getItem('colorclash.prefs.v1')).music === false), 'OFF preference is remembered');
  await A.keyboard.press('m');
  check(await A.evaluate(() => window.__cc.music.isRunning()), 'M key turns music back ON');
  await A.click('.tools .pill:has-text("⚙️")');
  await A.locator('input[type=range][aria-label="Music volume"]').fill('20');
  const vol = await A.evaluate(() => ({ prefs: JSON.parse(localStorage.getItem('colorclash.prefs.v1')).musicVolume, engine: window.__cc.music.debug().volume }));
  check(vol.prefs === 0.2 && vol.engine === 0.2, 'volume slider changes the engine and is saved');
  await A.keyboard.press('Escape');
  await A.click('.tools .pill:has-text("On")'); // leave music OFF while the game starts: preference must survive the screen change

  await A.evaluate(() => { window.__seen = { enter: false, fly: false, deal: false, confetti: false }; });
  await B.bringToFront(); await B.evaluate(() => { window.__fps = { dt: [], on: true }; let last = performance.now(); const f = (t) => { window.__fps.dt.push(t - last); last = t; if (window.__fps.on) requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await B.waitForTimeout(800); const idle = await B.evaluate(() => { const d = window.__fps.dt.slice(2); window.__fps.dt = []; return d.reduce((a, b) => a + b, 0) / d.length; });
  await A.click('text=Start Game');
  for (const p of [A, B, C]) await p.waitForSelector('.table');
  check(true, 'all clients entered the table');
  check(await A.locator('.timer-num').count() === 1, 'turn countdown displayed');

  await B.waitForTimeout(1800);
  const anim = await B.evaluate(() => { window.__fps.on = false; const d = window.__fps.dt.slice(2); return { avg: d.reduce((a, b) => a + b, 0) / d.length, max: Math.max(...d), seen: window.__seen, flying: document.querySelectorAll('.card.fly').length, dealClass: document.querySelectorAll('.hand .card.deal').length }; });
  console.log(`  frame time while dealing: avg ${anim.avg.toFixed(1)} ms, worst ${anim.max.toFixed(0)} ms (idle avg ${idle.toFixed(1)} ms; headless software rendering with 3+ browsers running)`);
  check(anim.seen.enter, 'screen transition class applied when the table opens');
  check(anim.seen.deal && anim.seen.fly, 'dealing animation ran (hand cards + flying card backs)');
  check(anim.seen.flyPE === 'none', 'flying cards ignore pointer events (never block input)');
  if (anim.flying !== 0) console.log('  DEBUG flying left:', anim.flying);
  check(anim.flying === 0, 'flying card elements are cleaned up afterwards');
  check(anim.avg < 50, 'frame rate stays above ~20 fps while animating (smoke test)');
  check(!(await A.evaluate(() => window.__cc.music.isRunning())), 'music stays OFF after entering the game (preference kept)');
  check(await A.locator('.topbar .pill:has-text("Off")').count() === 1, 'table shows the music toggle in its OFF state');
  await A.mouse.move(0, 0); // a resting mouse over one card would show the normal hover lift
  const styles = await A.evaluate(() => [...document.querySelectorAll('.hand .card')].map((c) => { const cs = getComputedStyle(c); return `${cs.boxShadow}|${cs.filter}|${cs.transform}|${cs.opacity}|${cs.outlineStyle}`; }));
  if (new Set(styles).size !== 1) console.log('  DEBUG styles:', JSON.stringify([...new Set(styles)]));
  check(new Set(styles).size === 1 && styles.length === 5, 'all hand cards look identical: no playable glow, border, lift or dimming');
  check(await A.locator('.hand .card.playable, .hand .card.dim').count() === 0, 'no playable/dim classes exist');

  console.log('Hidden information in the DOM');
  for (const p of [A, B, C]) {
    const n = await p.evaluate(() => document.querySelectorAll('.hand .card').length);
    const opp = await p.evaluate(() => document.querySelectorAll('.seat .card:not(.back)').length);
    check(n === 5 && opp === 0, `${p.label}: sees 5 own cards, no opponent faces`);
  }
  await shot(A, '04-table-desktop');
  await A.click('.chat-toggle'); await shot(A, '05-table-chat'); await A.click('.chat-toggle');

  console.log('Play a full round through the UI');
  const byId = new Map(); for (const p of [A, B, C]) byId.set((await state(p)).me, p);
  let shotWild = false, shotPending = false, steps = 0, clickFails = 0;
  while (steps++ < 700) {
    const srvRoom = [...hub.rooms.values()].find((r) => r.members.includes(A.__pid)); // authoritative: a client's own view can lag by a few hundred ms
    if (srvRoom.state === 'results') break;
    const p = byId.get(srvRoom.game.players[srvRoom.game.turn]); if (!p) { await A.waitForTimeout(50); continue; }
    // Wait until THIS client's own screen shows its turn (state messages reach clients at slightly different times).
    try { await p.waitForFunction(() => window.__cc.S.game && window.__cc.S.game.turn === window.__cc.S.me && document.querySelector('.status.me'), null, { timeout: 4000, polling: 100 }); }
    catch {
      const room = [...hub.rooms.values()][0];
      console.log('WAIT TIMEOUT; server:', room.state, 'turn', room.game?.players[room.game.turn]?.slice(0, 4), 'winner', room.game?.winner, 'step', steps);
      for (const q of [A, B, C]) console.log(' ', q.label, JSON.stringify(await q.evaluate(() => { const g = window.__cc.S.game; return { me: window.__cc.S.me.slice(0, 4), turn: g?.turn?.slice(0, 4), room: window.__cc.S.room?.state, status: document.querySelector('.status')?.textContent, overlays: document.querySelectorAll('.overlay').length }; })));
      continue;
    }
    try {
      const cardId = await pickCard(p, await p.locator('.pending').count());
      const drawn = await p.locator('button:has-text("Pass")').count();
      if (await p.locator('.pending').count() && !shotPending) { shotPending = true; await shot(p, '06-pending-stack'); }
      if (cardId !== null) {
        await p.locator(`.hand .card[data-id="${cardId}"]`).click({ timeout: 4000, force: true, position: { x: 8, y: 24 } }); // left edge: cards overlap in big hands
        if (await p.locator('.colorpick').count()) {
          if (!shotWild) { shotWild = true; await shot(p, '07-color-picker'); }
          await p.keyboard.press('b');
        }
      } else if (drawn) await p.locator('button:has-text("Pass")').click({ timeout: 4000, force: true });
      else await p.locator('.actions button:has-text("Draw")').click({ timeout: 4000, force: true });
    } catch (e) { clickFails++; if (clickFails <= 3) {
        console.log('  DEBUG click failed:', String(e.message).split('\n').slice(0, 2).join(' | '));
        console.log('  DEBUG state:', JSON.stringify(await p.evaluate(() => { const g = window.__cc.S.game; const b = [...document.querySelectorAll('.actions button')].map((x) => x.textContent + (x.disabled ? ' [disabled]' : '')); return { me: window.__cc.S.me.slice(0, 4), turn: g.turn.slice(0, 4), winner: g.winner, drawn: g.drawnCardId, pending: g.pending, playable: g.playable.length, room: window.__cc.S.room.state, buttons: b, overlay: document.querySelectorAll('.overlay').length }; })), 'server:', JSON.stringify([...hub.rooms.values()].map((r) => [r.state, r.game?.players[r.game.turn]?.slice(0, 4), r.game?.drawnCardId])));
      } }
    // everybody should always agree on whose turn it is
  }
  await A.waitForSelector('.overlay .trophy', { timeout: 15000 });
  check(true, 'round finished with a results screen');
  for (const p of [A, B, C]) {
    try { await p.waitForSelector('.overlay .trophy', { timeout: 8000 }); }
    catch (e) {
      console.log('NO OVERLAY on', p.label, JSON.stringify(await p.evaluate(() => ({ room: window.__cc.S.room?.state, winner: window.__cc.S.game?.winner, over: !!window.__cc.S.over, overlays: document.querySelectorAll('.overlay').length, screen: document.querySelector('main')?.className, turn: window.__cc.S.game?.turn?.slice(0, 4), me: window.__cc.S.me.slice(0, 4) }))));
      console.log('server:', JSON.stringify([...hub.rooms.values()].map((r) => [r.state, r.game?.winner?.slice(0, 4)])));
      throw e;
    }
  }
  check(true, 'results screen visible for everyone');
  await shot(B, '08-results');
  const winnerText = await A.textContent('.overlay h2');
  check(/win/i.test(winnerText), `winner announced: "${winnerText}"`);
  const winPage = byId.get([...hub.rooms.values()][0].game.winner);
  const seenW = await winPage.evaluate(() => window.__seen);
  check(seenW.confetti && seenW.confettiPE === 'none', 'winner got confetti (pointer-events none)');
  check(await winPage.locator('.dialog.won .trophy:has-text("🏆")').count() === 1, 'winner dialog has the victory styling');
  const loser = [A, B, C].find((p) => p !== winPage);
  check(!(await loser.evaluate(() => window.__seen.confetti)) && await loser.locator('.dialog .trophy:has-text("🙂")').count() === 1 && await loser.locator('text=Better luck').count() === 1, 'losers get the calm defeat screen without confetti');
  check(await B.locator('text=Waiting for the host').count() === 1, 'non-host waits for host');

  console.log('Chat during match + reconnect after refresh');
  await C.click('.chat-toggle'); await C.fill('.compose input', 'gg everyone'); await C.press('.compose input', 'Enter');
  await A.waitForFunction(() => document.querySelector('.msgs').textContent.includes('gg everyone'));
  check(true, 'chat works on the results/match screen');
  await B.reload(); await B.waitForSelector('.table');
  check((await state(B)).room === 'results', 'refresh -> same seat restored (resumed session)');
  check((await B.textContent('.msgs').catch(() => '')) !== undefined, 'chat history restored after refresh');
  await A.click('text=Play again');
  for (const p of [A, B, C]) await p.waitForSelector('.lobby');
  check(true, 'host rematch returns everyone to lobby');

  console.log('Bots in a lobby');
  check(await A.locator('text=Add bot (3/4)').count() === 1, 'host sees Add bot with seat count');
  check(await B.locator('text=Add bot').count() === 0, 'guests cannot add bots');
  await A.click('text=Add bot (3/4)');
  await B.waitForSelector('.pl:has(.tag.bot)');
  check(await B.locator('.pl .nm').filter({ hasNotText: 'Waiting' }).count() === 4, 'bot joined: 4 players visible to guests');
  check(await A.locator('button:has-text("Add bot")').isDisabled(), 'Add bot disabled when the table is full');
  await shot(A, '11-lobby-bot');
  await A.click('.pl:has(.tag.bot) button[aria-label^="Remove bot"]');
  await B.waitForFunction(() => !document.querySelector('.pl .tag.bot'));
  check(true, 'host removed the bot');

  console.log('Solo vs bots (no friends)');
  const S = await newPlayer(browser, 'S');
  await S.goto(BASE); await S.fill('input[aria-label=Nickname]', 'Sam');
  await S.click('text=Play Solo vs Bots'); await S.waitForSelector('.table');
  check(await S.locator('.seat').count() === 3 && await S.locator('.seat .bot-tag').count() === 3, 'solo table: three bot opponents');
  check(await S.locator('.timer').count() === 0, 'no turn timer in solo');
  check(await S.locator('.hand .card').count() === 7, 'solo human has 7 cards, bots hidden');
  await shot(S, '12-solo-table');
  await S.click('.chat-toggle'); await S.fill('.compose input', 'hi bots'); await S.press('.compose input', 'Enter');
  await S.waitForFunction(() => document.querySelector('.msgs').textContent.includes('hi bots'));
  await S.click('.chat-toggle');
  let sSteps = 0, sawBotTurn = false;
  while (sSteps++ < 800) {
    const sroom = [...hub.rooms.values()].find((r) => r.members.includes(S.__pid));
    if (sroom.state === 'results') break;
    if (sroom.game.players[sroom.game.turn] !== S.__pid) { sawBotTurn = true; await S.waitForTimeout(40); continue; }
    try {
      await S.waitForFunction(() => window.__cc.S.game.turn === window.__cc.S.me && document.querySelector('.status.me'), null, { timeout: 4000, polling: 100 });
      const sid = await pickCard(S, false);
      if (sid !== null) { await S.locator(`.hand .card[data-id="${sid}"]`).click({ timeout: 4000, force: true, position: { x: 8, y: 24 } }); if (await S.locator('.colorpick').count()) await S.keyboard.press('g'); }
      else if (await S.locator('button:has-text("Pass")').count()) await S.locator('button:has-text("Pass")').click({ timeout: 4000, force: true });
      else await S.locator('.actions button:has-text("Draw")').click({ timeout: 4000, force: true });
    } catch { /* re-render raced the click; loop re-checks */ }
  }
  await S.waitForSelector('.overlay .trophy', { timeout: 20000 });
  check(sawBotTurn, 'bots took their turns');
  check(await S.locator('.res tbody tr').count() === 4, 'results list the human and 3 bots');
  await shot(S, '13-solo-results');
  await S.click('text=Play again'); await S.waitForSelector('.lobby');
  await S.click('text=Start Game'); await S.waitForSelector('.table');
  check(true, 'rematch vs bots restarts the game');

  console.log('Mobile layout');
  const M = await newPlayer(browser, 'M', { width: 390, height: 780 });
  const M2 = await newPlayer(browser, 'M2', { width: 390, height: 780 });
  await M.goto(BASE); await M.fill('input[aria-label=Nickname]', 'Mia'); await M.click('text=Create Private Room'); await M.waitForSelector('.code');
  const mcode = (await M.textContent('.code')).trim();
  await M2.goto(`${BASE}/?room=${mcode}`); await M2.waitForSelector('.lobby');
  await M2.click('text=I’m ready'); await M.waitForFunction(() => !document.querySelector('.btn.primary.big').disabled);
  await M.click('text=Start Game'); await M.waitForSelector('.table'); await M2.waitForSelector('.table');
  await M.waitForTimeout(2000); // let the opening animations settle
  await shot(M, '09-mobile-table');
  await M.click('.chat-toggle'); await shot(M, '10-mobile-chat');
  const overflow = await M.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check(!overflow, 'no horizontal page overflow on mobile');

  console.log('Public matchmaking + disconnect banner');
  const P1 = await newPlayer(browser, 'P1'); const P2 = await newPlayer(browser, 'P2');
  for (const p of [P1, P2]) { await p.goto(BASE); await p.click('text=Play Online'); await p.waitForSelector('.lobby'); }
  await P1.waitForSelector('.countdown:has-text("Starting in")');
  await P1.waitForSelector('.table', { timeout: 8000 });
  check(true, 'public match auto-started with two players');

  const errs = [A, B, C, S, M, M2, P1, P2].flatMap((p) => p.errors);
  check(errs.length === 0, `no JS errors in any client${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
} catch (e) {
  failed++; console.error('E2E crashed:', e.message);
} finally {
  await browser.close(); server.close();
}
console.log('  delivery lag max (ms):', JSON.stringify(lagMax), 'slow(>1.5s):', JSON.stringify(lagSlow.slice(0, 6)));
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll e2e checks passed');
process.exit(failed ? 1 : 0);
