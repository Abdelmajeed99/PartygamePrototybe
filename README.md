# Party Platform

A local-multiplayer party game platform. One computer opens the **host screen** (a shared display), everyone else joins from their **phone browser** by scanning a QR code, and the server runs the games. No installs, no accounts, no internet connection — everything stays on your Wi-Fi.

Ships with two games:

- **Signal Lost** — hidden roles, timed night / day / vote phases (5–10 players).
- **Bluff** — make up convincing lies and spot the real answer (3–10 players).

Every screen and both games are **English and Arabic** with full right-to-left mirroring, and each device picks its own language — one room can mix languages live (see [Languages & RTL](#languages--rtl)).

Adding another game takes one folder plus one line in the registry (see [Adding a third game](#adding-a-third-game)).

---

## Quick start

Requirements: **Node.js 20 or newer** and npm. Phones must be on the **same Wi-Fi** as the computer running the server.

```bash
npm install
npm run dev
```

`npm run dev` builds the browser client and starts the server on `0.0.0.0:3000`. At startup it prints the addresses to use, for example:

```
  Party Platform is running
  Local:  http://localhost:3000
  LAN:    http://192.168.1.20:3000
```

1. On the host computer, open the **LAN** address (shown on the host page too).
2. The host page shows a QR code, the 4-character room code and the join link.
3. Players scan the QR code (or open `http://<lan-ip>:3000/play` and type the room code + a name).
4. Pick a game in the lobby once enough players have joined, then press **Start game**.
5. Each device can switch between **English** and **العربية** at any time from the gear button in its header (saved per device; the host and every phone can use different languages in the same room).

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run dev` | Build the client, then start the server (use this to play). |
| `npm start` | Start the server using the previously built client. |
| `npm run build` | Build the React client into `dist/client`. |
| `npm test` | Run the unit, engine-harness and server integration tests. |
| `npm run typecheck` | Type-check everything with `tsc --noEmit`. |

Set a different port with `PORT=4000 npm run dev` (PowerShell: `$env:PORT=4000; npm run dev`). The advertised LAN URL uses that port.

Rooms live **in memory only**. When the host page disconnects (tab closed/refreshed) the room ends immediately and players are told. Refreshing a **player** page is safe: their seat is restored automatically from a token saved in `localStorage`.

---

## How to play

### Signal Lost (5–10 players)

A social-deduction game of saboteurs aboard a dying relay station.

**Roles** (dealt secretly to phones):

- **Crew** — no night action; discuss and vote.
- **Medic** — secretly on the Crew side. Each night protects one living player (can be themselves). If the Compromised target that player, the cut is blocked. If the Medic is ejected, protection is gone.
- **Compromised** — 1 at 5–6 players, 2 at 7–10 players. Each night they choose one Crew-side player (Crew or Medic) to cut off. They see each other's names and current picks. With two Compromised, **both must pick the same target** or the cut scatters (nobody is cut off).

**A round has three phases:**

1. **Night (60 s)** — Compromised pick a target, the Medic protects someone, everyone else waits. The night resolves early as soon as all living Compromised agree **and** a living Medic has chosen (or the Medic is dead), otherwise it resolves when the timer runs out. A Crew-side player cut off in the night is **not ejected**: they stay in the game, but **cannot vote during that day's vote** (and can still be voted for).
2. **Day (3 min)** — the host screen announces what happened: who was cut off, that the Medic blocked the cut, or that the cut scattered. Everyone talks out loud. The host can press **Call the vote now** to skip the rest of the day; otherwise the vote starts when the timer ends.
3. **Vote (30 s)** — every living player who was **not cut off** votes on their phone for any other living player. You can change your vote by tapping someone else until every eligible voter has voted; the vote resolves the moment the last ballot lands (or when the timer runs out). **Plurality ejects** that player and reveals their role; a **tie ejects nobody**; if nobody votes, nobody is ejected.

**Winning:**

- **Crew wins** the moment every Compromised has been ejected.
- **Compromised win** the moment their living count is equal to or greater than everyone else still alive (the Medic counts on the Crew side).

Ejected players become spectators: they see everyone's role on their phone, can watch the game continue, and take no actions. After the game ends all roles are revealed on the host screen and on phones.

**On your phone:** at night the Compromised and Medic get a tappable list of targets (you can change your pick until the night resolves); Crew just wait. During the vote, eligible voters tap a name to cast their vote. Countdowns come from the server clock, so phone clock skew doesn't matter.

**On the host screen:** the big display never shows secret roles during play. It walks through Night → Morning report → Vote → result, shows how many ballots are in, and reveals roles when the game ends. Buttons: **Call the vote now** during the day; **Start a new room** after the game.

### Bluff (3–10 players)

A game of believable lies.

**Setup:** each round one player is the **Reader** (rotates to the next seat every round). The Reader sees a trivia question and its real answer; everyone else sees only the question.

**Each round:**

1. **Answering** — everyone except the Reader types a fake answer on their phone (max 120 characters). Fakes can't match the real answer or another fake. The Reader reads the question aloud and must not give away the truth.
2. **Voting** — once every fake is in, the real answer is shuffled together with the fakes and shown to voters on their phones and on the host screen. Everyone except the Reader votes for the answer they think is real. You **can't vote for your own lie**, and you can **change your vote** until the last ballot is in. The Reader does not vote.
3. **Reveal** — the host screen shows the truth, who wrote each lie, who voted for what, and the points. The host presses **Next round** to pass the Reader role to the next player.

**Scoring:**

- **+1000** to the author of a fake for every player who votes for it.
- **+500** to each player who finds the real answer.
- **+500** to the Reader if **nobody** finds the truth.

First player to reach **5000** points after a round wins. If several players cross 5000 in the same round, the highest score wins; an exact tie goes to the earliest seat. Bluff is untimed — the host advances from reveal to the next round (70+ questions are built in and shuffled; rounds keep going if they run out).

**On your phone:** non-Readers type a lie and later tap the answer they think is true (letters A/B/C…, your own lie is marked and disabled; your current vote is highlighted). The Reader sees the real answer on their phone to read along. After each round the phone shows the truth, who voted for what, and the scoreboard.

**On the host screen:** question, reading progress / ballot progress, the shuffled options during voting (without the truth), then the full reveal and live scoreboard.

---

## Languages & RTL

The platform ships in **English** and **Arabic** (Modern Standard Arabic, فصحى). Language is **per client, not per room**: the host picks its own language, every phone picks its own, and each device can change it at any time from the gear button in the header. The choice is saved in `localStorage` (`party-platform:locale`) and one room can run Arabic, English and any other supported language at the same time.

- **Server-side localization.** The server tracks a locale per connection (set at `host:create` / `player:join` and changeable at any time with `client:setLocale`). Every room snapshot, lobby, game view, error message, `room:closed` notice and toast is rendered in that peer's locale, and switching locale re-sends the current lobby / game view immediately so nothing is lost mid-round. Game content localizes per viewer too: Bluff draws from the locale's question bank (70 questions written natively in Arabic in `src/locales/ar-content.ts`; the English bank in `src/games/bluff/questions.ts` is untouched), and Signal Lost role text, win details and round outcomes come from the catalog. Secret roles stay role ids in views — the client localizes their labels.
- **Direction comes from the locale.** The locale registry declares `dir` (`ltr` for `en`, `rtl` for `ar`) and the active locale sets `<html lang dir>`. A tiny pre-paint script in `src/client/index.html` applies the stored locale before first paint, so there is no LTR→RTL flash on reload. Unknown tags fall back to English and regional tags normalize (`ar-EG` → `ar`).
- **True RTL mirroring, not just right-aligned text.** The stylesheet uses CSS logical properties throughout (`margin-inline-start/end`, `padding-inline`, `inset-inline-*`, `border-start/end`, `text-align: start/end`) and no physical `left`/`right` layout properties. Direction-implying icons (the next / advance arrow in `src/client/ui.tsx`) mirror automatically via `html[dir='rtl'] .dir-icon`. Player names and other mixed Arabic/Latin strings are wrapped in `<bdi>` or marked `dir="auto"` so lists never scramble; room codes, join links and inputs stay `dir="ltr"`. Multiple-choice options use Arabic letters `أ ب ج د …` in Arabic (`optionLetters` in the locale registry).
- **Arabic typography.** `src/client/main.tsx` loads **IBM Plex Sans Arabic** (the Arabic subset from `@fontsource/ibm-plex-sans-arabic`) for Arabic; `html[lang='ar']` bumps the base size to 17px with line-height `1.6` and `letter-spacing: 0`. English keeps the system font stack.
- **Numerals.** Every timer, score, vote count and interpolated number goes through the single formatter `formatNumber()` in `src/i18n/index.ts`. Arabic defaults to Western digits (`0123456789`); changing the `digits: 'arabic'` field on the `ar` registry entry switches all of them to `٠١٢٣٤٥٦٧٨٩` at once.
- **No hardcoded UI copy.** Every user-facing string in the client goes through `t()`; the catalog is a flat `Record<MessageKey, string>` and `MessageKey` is derived from the English file, so a missing key in any other locale fails the type check.

### Adding a language

Adding a language is one new file plus one registry line — no component or server changes:

1. Create `src/locales/<code>.ts` exporting the catalog typed as `Record<MessageKey, string>` (copy `en.ts` and translate the values). A missing or extra key fails `npm run typecheck` and the parity test.
2. Add one entry to `LOCALES` in `src/i18n/index.ts`:

```ts
fr: {
  id: 'fr',
  name: 'French',
  nativeName: 'Français',
  dir: 'ltr',
  digits: 'western',
  messages: fr,
  // optional: bluffQuestions, optionLetters
},
```

Optional fields let a locale supply its own Bluff question bank and option letters (e.g. Greek `Α Β Γ Δ`). Everything else — the language picker, `<html lang dir>`, server messages, errors, game content — follows from the registry.

### Localization guarantees (tests)

- `src/i18n/i18n.test.ts` — every locale defines exactly the same keys with the same `{placeholders}` and no empty strings; registry metadata, `normalizeLocale`, `t()` interpolation, `formatNumber` (Western default + `digits: 'arabic'` switch), option letters, localized game summaries and engine views/outcomes.
- `src/locales/ar-content.test.ts` — at least 60 (ships with 70) native, unique Arabic Bluff questions, index-aligned with the English bank; the English bank stays untouched.
- `src/client/i18n-coverage.test.ts` — parses every `src/client/**/*.tsx` with the TypeScript compiler API and **fails if any user-facing string is hardcoded** (JSX text, user-facing attributes such as `placeholder` / `title` / `aria-label`, toast and error calls, rendered literals, ternaries and templates) instead of coming through `t()`.
- `src/server/i18n-room.test.ts` — mixed-language `RoomManager` scenarios: localized lobby, per-peer Bluff and Signal Lost views, mid-round locale switches, localized validation errors and malformed frames, session replacement and room-closure notices in each peer's own language.

### Side-by-side screenshots (English LTR vs Arabic RTL)

Each image shows the same room and the same game state after switching the same client between English and Arabic at runtime. The mixed-language test rooms used Arabic and English names together, so `<bdi>` / `dir="auto"` name handling is visible too.

**Host — lobby**

![Host lobby: English LTR on the left, Arabic RTL on the right](docs/screenshots/host-lobby-side-by-side.png)

**Host — Bluff, round 1 (making up a lie)**

![Host Bluff round: English LTR on the left, Arabic RTL on the right](docs/screenshots/host-bluff-round-side-by-side.png)

**Host — Bluff, vote (Arabic option letters أ ب ج د, mixed-language answers)**

![Host Bluff vote: English LTR on the left, Arabic RTL on the right](docs/screenshots/host-bluff-vote-side-by-side.png)

**Host — Bluff, reveal and scoreboard**

![Host Bluff reveal: English LTR on the left, Arabic RTL on the right](docs/screenshots/host-bluff-reveal-side-by-side.png)

**Host — Signal Lost, day (morning report)**

![Host Signal Lost day: English LTR on the left, Arabic RTL on the right](docs/screenshots/host-signal-day-side-by-side.png)

**Phone — Bluff, vote**

![Phone Bluff vote: English LTR on the left, Arabic RTL on the right](docs/screenshots/player-bluff-vote-side-by-side.png)

**Phone — Signal Lost, night (secret role and target picker)**

![Phone Signal Lost night: English LTR on the left, Arabic RTL on the right](docs/screenshots/player-signal-night-side-by-side.png)

More captures live in `docs/screenshots/` (individual single-language full-page shots for every state above, `host-signal-night-side-by-side.png`, `player-bluff-round-side-by-side.png`, `player-signal-day-side-by-side.png`, and `room-closed-ar.png` showing the server-pushed "room closed" notice in Arabic).

---

## Adding a third game

Games are plugins. The server and the client know nothing about Signal Lost or Bluff specifically; the server only imports the registry in `src/games/index.ts`, and the client renders each game's own board/controller components.

### 1. Create the folder

Add `src/games/my-game/` with:

- `engine.ts` — pure state, transitions and views.
- `index.ts` — exports a `GameDefinition` object.
- `engine.test.ts` — tests (including the shared harness, see below).

### 2. Implement the contract (`src/games/types.ts`)

```ts
export interface GameDefinition<TState> {
  id: string;                 // url/registry-safe id, e.g. "my-game"
  name: string;               // static English fallback metadata
  description: string;        // static English fallback metadata
  minPlayers: number;
  maxPlayers: number;

  create(players: GamePlayer[], rng: () => number): TState;
  reduce(state: TState, action: GameAction, rng: () => number): TState;
  playerView(state: TState, playerId: string, locale?: LocaleCode): unknown;
  hostView(state: TState, locale?: LocaleCode): unknown;
  isOver(state: TState, locale?: LocaleCode): GameOver | null;
  phaseDeadline?(state: TState): number | null; // ms epoch, or null when untimed
}
```

The lobby shows a game's title and blurb from the catalog keys `game.<id>.name` and `game.<id>.description` (see `gameSummaries(locale)` in `src/games/index.ts`), so adding a game also means adding those two keys to every locale file. `playerView`, `hostView` and `isOver` receive the viewer's locale (default `'en'`); use `t(locale, 'some.key')` from `src/i18n` for any text in views and outcomes so phones and the host screen can be in different languages at once.

Rules the platform relies on:

- **`create` and `reduce` are pure.** Never mutate `state`; return a new object when something changed and **return the same `state` reference** for invalid, out-of-turn or no-op actions (the server turns that into an "invalid move" error and broadcasts nothing).
- **All randomness comes from the `rng` parameter.** It is a seeded generator owned by the room, so the same seed + actions always produces the same game.
- **Actions:** `{ playerId, type, payload }`. The server fills in the actor (`playerId`) and `payload.now` (ms timestamp) before calling `reduce`:
  - `playerId` is the acting player's seat id for moves from phones.
  - `playerId` is `HOST_ID` for host moves and `SYSTEM_ID` for system moves.
  - At the start of a game the server dispatches `{ playerId: SYSTEM_ID, type: 'BEGIN', payload: { now } }` — your engine should return the un-started state from `create` and start play in `BEGIN`.
  - When `phaseDeadline(state)` returns a timestamp, the server sets a timer. When it fires, the server dispatches `{ playerId: SYSTEM_ID, type: 'TIMEOUT', payload: { now } }`. `TIMEOUT` must only advance when `now >= deadline`.
  - Host buttons send custom action types with `playerId = HOST_ID`.
  - Validate `playerId` (and `payload`) yourself inside `reduce`; never trust that a player only sends their own actions — check who is allowed to do what (e.g. reject `BEGIN`/`TIMEOUT`/host moves from players).
- **Views are the only thing clients see.** `playerView(state, playerId)` returns that seat's filtered view — never include secrets that seat shouldn't know. `hostView(state)` goes to the shared screen (and must not leak hidden roles while they are secret). Views must be JSON-serializable.
- **`isOver(state)`** returns `null` while playing, or `{ winner, detail }` when finished (`detail` is shown to everyone). Once over, `phaseDeadline` should be `null`.
- **Countdowns** use `phaseDeadline`, and `TIMEOUT` resolves the phase; optional phases simply return `null`.

A minimal skeleton:

```ts
// src/games/my-game/engine.ts
import { SYSTEM_ID, type GameAction, type GameOver, type GamePlayer } from '../types';
import { actionNow, shuffle } from '../util';

export interface MyGameState {
  phase: 'waiting' | 'picking' | 'over';
  started: boolean;
  players: { id: string; name: string; score: number }[];
  deadline: number | null;
  winner: string | null;
}

export function createMyGame(players: GamePlayer[], rng: () => number): MyGameState {
  return {
    phase: 'waiting',
    started: false,
    players: shuffle(players, rng).map((p) => ({ id: p.id, name: p.name, score: 0 })),
    deadline: null,
    winner: null,
  };
}

export function reduceMyGame(state: MyGameState, action: GameAction, _rng: () => number): MyGameState {
  if (action.type === 'BEGIN' && action.playerId === SYSTEM_ID && !state.started) {
    return { ...state, started: true, phase: 'picking', deadline: actionNow(action) + 20_000 };
  }
  if (action.type === 'TIMEOUT' && action.playerId === SYSTEM_ID && state.phase === 'picking') {
    if (actionNow(action) < (state.deadline ?? 0)) return state;
    return { ...state, phase: 'over', deadline: null, winner: state.players[0]!.id };
  }
  // ...handle player actions here, e.g. a PICK action that scores and ends the game...
  return state;
}

export function myGameIsOver(state: MyGameState): GameOver | null {
  if (!state.winner) return null;
  return { winner: state.winner, detail: 'Someone won!' };
}
```

```ts
// src/games/my-game/index.ts
import type { GameDefinition } from '../types';
import { createMyGame, myGameIsOver, reduceMyGame, type MyGameState } from './engine';

export * from './engine';

export const myGame: GameDefinition<MyGameState> = {
  id: 'my-game',
  name: 'My Game',
  description: 'One sentence for the lobby.',
  minPlayers: 2,
  maxPlayers: 8,
  create: createMyGame,
  reduce: reduceMyGame,
  playerView: (state, playerId) => ({ /* only what this player may see */ }),
  hostView: (state) => ({ /* what the shared screen may show */ }),
  isOver: myGameIsOver,
  phaseDeadline: (state) => (state.phase === 'picking' ? state.deadline : null),
};
```

### 3. Register it (one line)

```ts
// src/games/index.ts
import { myGame } from './my-game';

export const games: GameDefinition<any>[] = [signalLost, bluff, myGame];
```

The lobby, game picker, player ranges, Start gating, timer scheduling and WebSocket plumbing pick it up automatically. Add `game.my-game.name` and `game.my-game.description` to every catalog in `src/locales/` — the lobby and picker read titles and blurbs from there. If the game renders text, also accept the optional `locale` argument in its views and `isOver` and pass catalog keys through `t()`; the hardcoded-string test will otherwise flag any untranslated copy you add to the client.

### 4. Add UI for it

The host page and phone page dispatch on the view's `game` field:

- `src/client/host/MyGameHostBoard.tsx` — receives `{ view, deadline, offset, onAction }` and renders the shared board, calling `onAction('ACTION_TYPE', payload)` for host moves.
- `src/client/player/MyGamePlayerScreen.tsx` — receives `{ view, deadline, offset, action, notify }` and renders the phone controller, calling `action('ACTION_TYPE', payload)` for player moves.
- Add both to the `game === 'my-game'` branches in `src/client/HostApp.tsx` and `src/client/PlayerApp.tsx` (each has a small view-type import and one render branch). Use the existing boards/screens as templates for countdowns, tap targets and styling.

### 5. Test it

Use the shared harness in `src/games/harness.ts` from `src/games/my-game/engine.test.ts`:

```ts
import { describe, it } from 'vitest';
import { runGenericHarness, GameSession } from '../harness';
import { myGame } from './index';

describe('My Game', () => {
  it('satisfies the generic game contract', () => {
    runGenericHarness(myGame, { minPlayers: 2, maxPlayers: 8 });
  });
});
```

The harness checks the generic invariants every plugin must satisfy: purity and determinism (frozen clones, repeated runs), unknown/invalid actions returning the same state, JSON-serializable views, `isOver` consistency, timers/`TIMEOUT` behaviour and that secret information can be marked hidden from the wrong seats. Then write scenario tests with `GameSession` for your own rules, and run `npm test` + `npm run typecheck`.

That's the whole loop: one folder, one registry line, two small view components.

---

## LAN troubleshooting

If phones can't open the join link or the QR code doesn't load:

1. **Same network.** The phone and the host computer must be on the same Wi-Fi (not the phone on cellular data and not on a "Guest" SSID). If the host is wired, it still needs to be on the same router/LAN as the Wi-Fi.
2. **Use the LAN address, not localhost.** `http://localhost:3000` only works on the host computer. Phones need `http://<lan-ip>:3000` (printed at startup and shown on the host page). If the QR code was generated with the wrong network adapter's IP, open the printed LAN URL on the phone manually, or type the host's real IP.
3. **Firewall.** On Windows the first run usually pops up a "Windows Defender Firewall" prompt — allow Node.js on **Private networks**. If you missed it, allow Node.js through the firewall (Windows Security → Firewall & network protection → Allow an app through firewall → Node.js → Private). On macOS/Linux allow incoming connections to the Node process/port.
4. **Router isolation.** Many routers, guest networks, hotel/office Wi-Fi and some mesh systems enable "AP isolation" / "client isolation", which blocks devices from talking to each other. Turn it off, use the main network, or use a phone hotspot: connect the host computer and all phones to the hotspot.
5. **VPNs and virtual adapters.** A VPN (or Docker/WSL/Hyper-V/VirtualBox adapters) can make the server advertise the wrong IP. Disconnect the VPN or use the IP of the adapter that's actually on the Wi-Fi. The startup log prints the chosen LAN IP; the host page shows it too.
6. **Port already in use.** If port 3000 is taken, run on another port: `PORT=4000 npm run dev` (PowerShell: `$env:PORT=4000; npm run dev`) and use the new URL.
7. **QR code won't scan.** Make sure the host page is visible and bright; or just have players open `http://<lan-ip>:3000/play` and type the 4-character room code shown on the host screen.
8. **Player got disconnected.** Refresh the phone page — the seat is restored from the saved token. If the room is gone (`Room closed`), the host page was closed/refreshed; the host needs to create a new room. Keep the host tab open while playing.
9. **Host lost Wi-Fi.** The room is recreated by refreshing the host page (rooms are in memory and die with the host connection).
10. **Check the server directly.** From the phone's browser open `http://<lan-ip>:3000/healthz` — it should say `ok`. If that fails it's a network/firewall issue, not the game.

---

## Architecture & design notes

```
src/
  games/                  Pure game engines + registry (no server/UI imports)
    types.ts              Plugin contract (GameDefinition, actions, ids)
    util.ts               shuffle, mulberry32 seeded RNG, timestamp/text helpers
    harness.ts            Shared contract test harness
    index.ts              Registry: the ONLY games import the server uses
    signal-lost/          Signal Lost engine, tests, plugin definition
    bluff/                Bluff engine, English 70-question bank, tests, plugin
  i18n/index.ts           Locale registry, t(), formatNumber(), locale context + hook
  locales/                One catalog per language (en.ts, ar.ts) + Arabic Bluff bank (ar-content.ts)
  shared/protocol.ts      Wire message types shared by server and client
  server/
    index.ts              HTTP + WebSocket server, static files, heartbeat
    room.ts               RoomManager: rooms, seats, tokens, timers, per-peer locales
    static.ts             Static file serving for the built client
    lan.ts                LAN IP detection
  client/                 React 18 + Vite single-page app
    HostApp.tsx, PlayerApp.tsx, ui.tsx (shared components + locale switcher), host/, player/
    main.tsx, index.html  Entry, Arabic font import, pre-paint lang/dir script
    styles.css            Logical-property layout, RTL rules, Arabic typography
docs/screenshots/         Side-by-side English/Arabic RTL proof screenshots
dist/client/              Built client (generated by npm run build)
```

- **One server, two pages.** `GET /` serves the host page, `GET /play` the phone page, and `/ws` is the game WebSocket. The server binds `0.0.0.0` and serves the built React app from `dist/client`.
- **Authoritative server.** All state lives in `RoomManager` (map of 4-character room codes → rooms). Actions arrive over `/ws` as `{ type: 'player:action' | 'host:action', action }`; the server derives the actor from the socket's seat (never from client-supplied ids), stamps `now`, calls the game's pure `reduce`, and broadcasts freshly filtered views. Invalid moves leave the state untouched and return an `error` message, which clients show as a toast.
- **Per-player views only.** The server never sends the full game state; each phone gets `playerView(state, itsSeat, locale)` and the host gets `hostView(state, locale)`. Secret roles/answers exist only inside the engine state on the server.
- **Per-peer locale.** Each WebSocket connection carries a locale (default `en`; `host:create` / `player:join` send the initial locale and `client:setLocale` changes it later). The server never stores translated text in game state: it renders lobby snapshots, game views, the game-over detail, errors and room notices in the receiving peer's locale and resyncs just that peer when its locale changes. Bluff stores question indices and draws the text from each viewer's locale bank, so every screen shows the same question number in its own language.
- **Timers.** When a view is broadcast, `RoomManager` reads `phaseDeadline(state)`. If there is a deadline and the game isn't over, it sets a `setTimeout` for the remaining time (+15 ms cushion), fires `TIMEOUT` as the system actor, and reschedules if the engine hasn't reached the deadline yet. Changing state always clears and recomputes the timer.
- **Reconnect tokens.** Joining returns a random seat token. Phones store `{ token, playerId, name }` in `localStorage` per room code and send it on reconnect. A valid token reclaims the same seat at any point (even mid-game); if the seat is currently connected from another tab, that old socket is told `SESSION_REPLACED` and closed. New players can't join once the game has started (`JOIN_AFTER_START`), and seats beyond the selected game's `maxPlayers` are rejected (`ROOM_FULL`).
- **Room lifecycle.** Hosts create a room on connect (`host:create`); selecting a game validates it against the registry; Start is rejected outside the game's player range. When the host socket drops (or the host asks for a new room, which reuses the same socket), the old room is deleted, its timer cleared, and every player receives `room:closed` with a reason and message. There is no database and no persistence.
- **Dead phone cleanup.** The server pings sockets every 30 s and terminates unresponsive ones, marking their seat offline on the host roster. Offline seats stay reserved so the player can reconnect.
- **QR code.** Generated in the browser with `qrcode` from the join URL (`http://<lan-ip>:<port>/play?code=CODE`) the server advertises.
- **Styling.** Hand-written CSS (no UI framework): dark theme, mobile-first phone layout with large tap targets and thumb-reachable buttons, responsive host layout. Motion respects `prefers-reduced-motion`.
- **Privacy/scope.** No accounts, payments, analytics, ads, trackers or external backends. Everything runs locally on Node.

### Testing

`npm test` runs four layers:

- **Engine tests** (`src/games/*/engine.test.ts`) — rules, role distributions, timers, privacy of views, plus the shared `harness.ts` invariants and the requirement that Bluff ships at least 60 questions.
- **Room manager tests** (`src/server/room.test.ts`) — lobby flow, capacity, join-after-start, reconnect tokens, invalid/spoofed actions, timer dispatch, host-disconnect teardown, new-room flow.
- **Server integration tests** (`src/server/server.test.ts`) — real HTTP + WebSocket server with real clients playing Signal Lost and Bluff over the wire, reconnects, and disconnects.
- **Localization tests** (`src/i18n/i18n.test.ts`, `src/locales/ar-content.test.ts`, `src/client/i18n-coverage.test.ts`, `src/server/i18n-room.test.ts`) — catalog key/placeholder parity, number formatting, the native Arabic Bluff bank, a TypeScript-AST scan that fails on any hardcoded user-facing string in client components, and mixed-language rooms with live locale switching in `RoomManager`.
