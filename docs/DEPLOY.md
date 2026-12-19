# Deploying the multiplayer backend

CrazyGames only hosts your static client. The Socket.IO server must be hosted by you, reachable over **HTTPS/WSS**.
Socket.IO is open source and self-hosted, so there is no third-party networking fee: you pay only for the server.

## Requirements
* Node 20+, WebSocket support, a public HTTPS URL (WSS is required because the game is served over HTTPS).
* **Exactly one instance.** Rooms are in memory; multiple instances would split players across servers. One small instance handles many concurrent 4-player rooms because the game is turn-based and messages are tiny.
* Health check: `GET /health` returns `{"ok":true}`.

## Option A: any Docker host (Fly.io, Render, Railway, a VPS)
```bash
docker build -t colorclash-server .
docker run -p 3000:3000 \
  -e ALLOWED_ORIGINS="https://www.crazygames.com,https://*.crazygames.com" \
  colorclash-server
```
Put it behind the platform's HTTPS (all of the above provide it). Keep the instance count at 1 and disable scale-to-zero
if you want rooms to survive idle periods (a sleeping server drops lobbies). Check each provider's current pricing and free-tier limits yourself – they change.

## Option B: plain VPS
```bash
git clone … && cd colorclash && npm install --omit=dev
ALLOWED_ORIGINS="https://www.crazygames.com,https://*.crazygames.com" SERVE_CLIENT=0 PORT=3000 node server/index.js
```
Run it under systemd/pm2 and terminate TLS with Caddy or nginx (forward `Upgrade`/`Connection` headers for WebSockets).
Caddy example: `colorclash.example.com { reverse_proxy localhost:3000 }`.

## CORS / origins
`ALLOWED_ORIGINS` must contain the origin of the page that opens the socket. Inside CrazyGames the game runs in an iframe whose origin
may not be exactly `www.crazygames.com`. **Find the real one**: upload a test build (or use the CrazyGames preview), open the browser
console, run `location.origin`, and add it. Also add `http://localhost:5173` or your dev origin if you test the client from another port.
Rejected origins show up as failed connections in the browser console.

## Verify after deploying
1. `curl https://your-backend/health`
2. Build the package with your URL (see CRAZYGAMES.md) and test two devices through the CrazyGames preview.
3. Watch logs for `[report]` lines (chat reports) and `handler error`.

## Things this backend does not have (add if you need them)
Persistent accounts/stats, a database, horizontal scaling (needs Redis adapter + shared room state), per-IP connection limits
(put a reverse proxy/WAF in front), and a larger multilingual profanity list.
