# ColorClash – online multiplayer card game (CrazyGames-ready)

Original UNO-style game: 2–4 players, private rooms with invite codes/links, public matchmaking,
stackable +2/+4, real-time chat, reconnection, and optional server-side bots (solo play or filling empty seats). Authoritative Node.js server (Socket.IO); static HTML/JS client, no build step.

```
shared/rules.js   pure game engine (used by server + tests)       server/hub.js     rooms, lobby, timers, reconnect
server/bot.js     bot AI (pure function)                           server/chat.js    rate limit, filter, reports, quick messages      server/index.js   Socket.IO + origin checks + static files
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

## Bots (solo play and filling seats)
* **Play Solo vs Bots** (main menu): one click starts a 4-player game against 3 bots. The turn timer is off in solo games.
* **Private room with friends:** the host presses **Add bot** in the lobby (up to 4 seats in total). Two friends can play 2-player, or add 2 bots for a table of 4. Remove a bot with ✕.
* A lone host can also add 1–3 bots and press Start. Public matchmaking never adds bots, so *Play Online* is always real people.
* Bots run on the server through the same rules engine as everyone else and only see what a human would see (their own hand + the public table), so they cannot cheat.
  They "think" for about 1–2 s, sometimes forget to say UNO, and may catch you if you forget. They do not chat. Bots are always labelled 🤖.
* A room with no humans left is closed immediately (no endless bot-only games).
* Tuning lives in `DEFAULT_CONFIG` in `server/hub.js` (`botDelayMs`, `botCatchChance`, `botForgetUno`) and the heuristics in `server/bot.js`.

## Automated tests
```bash
npm test      # rules engine, rooms/lobby/timers/reconnect, chat, bots, CORS matcher (no dependencies needed)
npm run e2e   # drives real Chromium pages against the real server logic (needs Playwright + Chromium); also checks music, animations and the no-highlight rule
```
`e2e` replaces only the Socket.IO *transport* with an in-process bridge. It does not exercise the real `server/index.js`
socket layer or real network conditions – always do the manual multiplayer test above too.

## Controls
Mouse/touch, or keyboard: `← →` choose card, `Enter` play, `D` draw, `P` pass, `U` UNO, `C` chat, `M` music, `R/B/G/Y` (or 1–4) colour.
Cards in your hand always look the same: the game does not mark which cards are playable. Clicking an illegal card just shows a hint and the server still validates every move.

## Music and animation
* **Background music** is generated in the browser (`client/src/music.js`): an original, relaxed C-major chord loop with a soft pad, bass, gentle plucks and sparse bell notes. It uses no audio files or third-party material, so there is nothing to license and it adds ~0 KB to the download.
  It plays while you are in a room (lobby, match, results), fades in/out, pauses when the tab is hidden, and follows CrazyGames' `muteAudio` setting and ad breaks.
  Toggle it with the 🎵 button (lobby and table), the `M` key, or ⚙️ Settings, which also has the volume slider. Your choice is saved (localStorage) and survives screen changes, rematches and reloads.
* **Animations** (all `transform`/`opacity`, no libraries): dealing at the start of a round, cards flying to the discard pile and from the draw pile (also for other players), new-card entrance, turn-change pop, direction flip, screen transitions (menu ↔ lobby ↔ table), confetti and a trophy bounce for the winner, a calm screen for everyone else.
  They are overlays or one-shot CSS animations that never take pointer events, are capped (max 16 flying cards, 26 confetti pieces; fewer on 2-core devices), and are skipped when **Reduce motion** is on (Settings) or the OS asks for reduced motion.
  Because the screen re-renders on every server update, running animations are resumed (not restarted) after a re-render: see `continueAnim` in `client/src/anim.js`.

## Server configuration (environment variables)
| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | listen port |
| `ALLOWED_ORIGINS` | `http://localhost:5173` | comma-separated origins allowed to connect; `*` wildcards for subdomains. Same-host pages are always allowed |
| `SERVE_CLIENT` | on | set `0` in production (CrazyGames hosts the client) |
| `BLOCKLIST_WORDS` | – | extra comma-separated words for the chat filter |

Limits to know: room state lives in server memory, so run **one instance** (a restart ends running games), and sessions are not persisted.
