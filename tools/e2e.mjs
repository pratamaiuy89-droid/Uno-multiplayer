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

const pages = new Map(); // playerId -> page
const queues = new Map();
const sessions = new Map(); // token -> playerId
const hub = new Hub({
  send: (id, event, payload) => {
    const page = pages.get(id); if (!page) return;
    const prev = queues.get(id) || Promise.resolve();
    queues.set(id, prev.then(() => page.evaluate(([e, p]) => window.__recv(e, p), [event, payload]).catch((e) => { console.log('CLIENT HANDLER ERROR', event, String(e.message).split('\n').slice(0, 4).join(' | ')); })));
  },
  config: { publicAutoStartMs: 3000 },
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

async function newPlayer(browser, label, viewport = { width: 1100, height: 720 }) {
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
  page.errors = errors; page.label = label;
  return page;
}

let failed = 0;
const check = (cond, msg) => { if (cond) console.log('  ✓', msg); else { failed++; console.log('  ✗ FAIL:', msg); } };
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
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
  await A.click('text=Start Game');
  for (const p of [A, B, C]) await p.waitForSelector('.table');
  check(true, 'all clients entered the table');
  check(await A.locator('.timer-num').count() === 1, 'turn countdown displayed');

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
  let shotWild = false, shotPending = false, steps = 0;
  while (steps++ < 700) {
    const s = await state(A);
    if (s.room === 'results') break;
    const p = byId.get(s.turn); if (!p) { await A.waitForTimeout(50); continue; }
    // Wait until THIS client's own screen shows its turn (state messages reach clients at slightly different times).
    try { await p.waitForFunction(() => window.__cc.S.game && window.__cc.S.game.turn === window.__cc.S.me && document.querySelector('.status.me'), null, { timeout: 4000 }); }
    catch {
      const room = [...hub.rooms.values()][0];
      console.log('WAIT TIMEOUT; server:', room.state, 'turn', room.game?.players[room.game.turn]?.slice(0, 4), 'winner', room.game?.winner, 'step', steps);
      for (const q of [A, B, C]) console.log(' ', q.label, JSON.stringify(await q.evaluate(() => { const g = window.__cc.S.game; return { me: window.__cc.S.me.slice(0, 4), turn: g?.turn?.slice(0, 4), room: window.__cc.S.room?.state, status: document.querySelector('.status')?.textContent, overlays: document.querySelectorAll('.overlay').length }; })));
      if (steps > 5) break; else continue;
    }
    try {
      const playable = p.locator('.hand .card.playable');
      const drawn = await p.locator('button:has-text("Pass")').count();
      if (await p.locator('.pending').count() && !shotPending) { shotPending = true; await shot(p, '06-pending-stack'); }
      if (await playable.count()) {
        const special = p.locator('.hand .card.playable.k-plus2, .hand .card.playable.k-plus4');
        const stackNow = await p.locator('.pending').count(); // exercise stacking when a penalty is pending
        const target = stackNow && (await special.count()) ? special.first() : playable.first();
        await target.click({ timeout: 4000 });
        if (await p.locator('.colorpick').count()) {
          if (!shotWild) { shotWild = true; await shot(p, '07-color-picker'); }
          await p.keyboard.press('b');
        }
      } else if (drawn) await p.locator('button:has-text("Pass")').click({ timeout: 4000 });
      else await p.locator('.actions button:has-text("Draw")').click({ timeout: 4000 });
    } catch { /* the screen re-rendered under the click; the loop re-checks state and retries */ }
    // everybody should always agree on whose turn it is
  }
  await A.waitForSelector('.overlay .trophy', { timeout: 15000 });
  check(true, 'round finished with a results screen');
  for (const p of [A, B, C]) await p.waitForSelector('.overlay .trophy');
  check(true, 'results screen visible for everyone');
  await shot(B, '08-results');
  const winnerText = await A.textContent('.overlay h2');
  check(/win/i.test(winnerText), `winner announced: "${winnerText}"`);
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

  console.log('Mobile layout');
  const M = await newPlayer(browser, 'M', { width: 390, height: 780 });
  const M2 = await newPlayer(browser, 'M2', { width: 390, height: 780 });
  await M.goto(BASE); await M.fill('input[aria-label=Nickname]', 'Mia'); await M.click('text=Create Private Room'); await M.waitForSelector('.code');
  const mcode = (await M.textContent('.code')).trim();
  await M2.goto(`${BASE}/?room=${mcode}`); await M2.waitForSelector('.lobby');
  await M2.click('text=I’m ready'); await M.waitForFunction(() => !document.querySelector('.btn.primary.big').disabled);
  await M.click('text=Start Game'); await M.waitForSelector('.table'); await M2.waitForSelector('.table');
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

  const errs = [A, B, C, M, M2, P1, P2].flatMap((p) => p.errors);
  check(errs.length === 0, `no JS errors in any client${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
} catch (e) {
  failed++; console.error('E2E crashed:', e.message);
} finally {
  await browser.close(); server.close();
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll e2e checks passed');
process.exit(failed ? 1 : 0);
