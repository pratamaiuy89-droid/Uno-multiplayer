// Socket.IO wrapper. The session token lives in sessionStorage so that each browser tab is its own
// player (handy for local testing) and a refresh reconnects to the same seat.
const cfg = window.CC_CONFIG || {};
let socket = null;

export function connect(profile, { onStatus }) {
  if (typeof window.io === 'undefined') throw new Error('socket.io client library missing (client/vendor/socket.io.min.js)');
  // `auth` is a function so automatic reconnects re-read the stored token and rejoin the same seat.
  const readToken = () => { try { return sessionStorage.getItem('cc.token') || undefined; } catch { return undefined; } };
  socket = window.io(cfg.SERVER_URL || undefined, {
    auth: (cb) => cb({ token: readToken(), name: profile.name, avatar: profile.avatar }),
    transports: ['websocket', 'polling'], reconnectionDelayMax: 3000,
  });
  socket.on('session', ({ token: t }) => { try { sessionStorage.setItem('cc.token', t); } catch { /* ignore */ } });
  socket.on('connect', () => onStatus('connected'));
  socket.on('disconnect', (why) => onStatus(why === 'io server disconnect' ? 'taken-over' : 'reconnecting'));
  socket.on('connect_error', () => onStatus('reconnecting'));
  return socket;
}
export const on = (ev, fn) => socket.on(ev, fn);
export const request = (event, data = {}) => new Promise((resolve) => {
  if (!socket?.connected) return resolve({ ok: false, error: 'OFFLINE' });
  const t = setTimeout(() => resolve({ ok: false, error: 'TIMEOUT' }), 8000);
  socket.emit(event, data, (res) => { clearTimeout(t); resolve(res || { ok: false, error: 'NO_REPLY' }); });
});
