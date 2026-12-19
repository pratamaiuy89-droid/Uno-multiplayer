# ColorClash – online multiplayer card game (CrazyGames-ready)

Original UNO-style game: 2–4 players, private rooms with invite codes/links, public matchmaking,
stackable +2/+4, real-time chat, reconnection. Authoritative Node.js server (Socket.IO); static HTML/JS client, no build step.

```
shared/rules.js   pure game engine (used by server + tests)       server/hub.js     rooms, lobby, timers, reconnect
server/chat.js    rate limit, filter, reports, quick messages      server/index.js   Socket.IO + origin checks + static files
client/           index.html, styles.css, src/ (ui/, net, cg ...)  tools/            vendor.mjs, build-cg.mjs, e2e.mjs
docs/DEPLOY.md    backend hosting                                  docs/CRAZYGAMES.md  upload package + submission checklist
```

## Install & run locally
Requires Node 20+.
```bash
npm install        # also copies the Socket.IO browser client into client/vendor (postinstall)
npm start          # http://localhost:3000  (serves the game AND the multiplayer server)
```

## Test multiplayer
* **Same computer:** open http://localhost:3000 in two or three **tabs** (each tab is its own player; the session lives in sessionStorage) or in different browsers / a private window.
  Player 1: *Create Private Room*, then *Copy Invite Link* and paste it into the other tab (or type the 5-letter code and press *Join Room*).
* **Phone on the same Wi-Fi:** find your computer's LAN IP (e.g. `192.168.1.20`), allow Node through the firewall, open `http://192.168.1.20:3000` on the phone.
* **Reconnect:** during a game press F5 – you return to the same seat. Closing a tab for >60 s removes you (the rest continue).
* **Public match:** *Play Online* in two tabs – the match starts a few seconds after the second player arrives.
* **Chat:** `C` or the 💬 button. Try quick messages, sending quickly (rate limit), and the ⚑ report button on someone else's message.

## Automated tests
```bash
npm test      # rules engine, rooms/lobby/timers/reconnect, chat, CORS matcher (no dependencies needed)
npm run e2e   # drives real Chromium pages against the real server logic (needs Playwright + Chromium)
```
`e2e` replaces only the Socket.IO *transport* with an in-process bridge. It does not exercise the real `server/index.js`
socket layer or real network conditions – always do the manual multiplayer test above too.

## Controls
Mouse/touch, or keyboard: `← →` choose card, `Enter` play, `D` draw, `P` pass, `U` UNO, `C` chat, `R/B/G/Y` (or 1–4) colour.

## Server configuration (environment variables)
| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | listen port |
| `ALLOWED_ORIGINS` | `http://localhost:5173` | comma-separated origins allowed to connect; `*` wildcards for subdomains. Same-host pages are always allowed |
| `SERVE_CLIENT` | on | set `0` in production (CrazyGames hosts the client) |
| `BLOCKLIST_WORDS` | – | extra comma-separated words for the chat filter |

Limits to know: room state lives in server memory, so run **one instance** (a restart ends running games), and sessions are not persisted.
