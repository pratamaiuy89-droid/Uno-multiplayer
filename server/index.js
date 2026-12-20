// Socket.IO entry point. Thin adapter: sessions + origin checks + per-socket flood control.
import http from 'node:http';
import crypto from 'node:crypto';
import { Server } from 'socket.io';
import { Hub } from './hub.js';
import { serveStatic } from './static.js';
import { makeOriginMatcher, isSameHost } from './origin.js';

const PORT = process.env.PORT || 3000;
// Comma-separated list. For CrazyGames add their game origins plus your dev origin, e.g.
// ALLOWED_ORIGINS=https://www.crazygames.com,https://*.crazygames.com,http://localhost:5173
const ALLOWED = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean);
const matchOrigin = makeOriginMatcher(ALLOWED);

const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return; }
  if (process.env.SERVE_CLIENT !== '0' && serveStatic(req, res)) return;
  res.writeHead(404); res.end();
});

const io = new Server(server, {
  cors: { origin: (origin, cb) => cb(null, matchOrigin(origin)), methods: ['GET', 'POST'] },
  allowRequest: (req, cb) => cb(null, matchOrigin(req.headers.origin) || isSameHost(req.headers.origin, req.headers.host)),
  maxHttpBufferSize: 10_000, // chat + game payloads are tiny
  pingInterval: 10_000, pingTimeout: 10_000,
});

const sockets = new Map();   // playerId -> socket
const sessions = new Map();  // token -> playerId

const hub = new Hub({
  send: (playerId, event, payload) => sockets.get(playerId)?.emit(event, payload),
  config: {
    extraBlocked: (process.env.BLOCKLIST_WORDS || '').split(',').filter(Boolean),
    onReport: (r) => console.log('[report]', JSON.stringify(r)), // pipe to your moderation tooling
  },
});

const EVENTS = new Set(['profile:set', 'room:create', 'room:join', 'match:find', 'room:leave', 'room:ready', 'room:settings',
  'room:start', 'room:kick', 'room:addBot', 'room:rematch', 'game:play', 'game:draw', 'game:pass', 'game:uno', 'game:catch',
  'chat:send', 'chat:quick', 'chat:report']);

io.on('connection', (socket) => {
  const auth = socket.handshake.auth || {};
  let token = typeof auth.token === 'string' ? auth.token : null;
  let playerId = token && sessions.get(token);
  if (!playerId) {
    token = crypto.randomBytes(24).toString('hex');
    playerId = crypto.randomUUID();
    sessions.set(token, playerId);
  }
  // A second tab/device with the same token takes over the session.
  sockets.get(playerId)?.disconnect(true);
  sockets.set(playerId, socket);
  socket.emit('session', { token, playerId });
  hub.connect(playerId, { name: auth.name, avatar: auth.avatar });

  // Flood control: 40 events per 10 s per socket.
  let bucket = [];
  for (const ev of EVENTS) {
    socket.on(ev, (data, ack) => {
      const now = Date.now();
      bucket = bucket.filter((t) => now - t < 10_000);
      let res;
      if (bucket.length >= 40) res = { ok: false, error: 'FLOOD' };
      else {
        bucket.push(now);
        try { res = hub.handle(playerId, ev, data && typeof data === 'object' ? data : {}); }
        catch (e) { console.error('handler error', ev, e); res = { ok: false, error: 'SERVER_ERROR' }; }
      }
      if (typeof ack === 'function') ack(res);
    });
  }

  socket.on('disconnect', () => {
    if (sockets.get(playerId) === socket) { sockets.delete(playerId); hub.disconnect(playerId); }
  });
});

server.listen(PORT, () => console.log(`ColorClash server on :${PORT} (origins: ${ALLOWED.join(', ')})`));
