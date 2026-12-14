# THE LAST PIXEL

A neon pixel-art arcade survival game built with Phaser 3. The world has been
erased: collect the scattered pixels, carry them back to the core and rebuild
it, while corrupted pixels hunt you.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static build in dist/
npm run preview    # serve the build
```

Solo mode runs entirely in the browser. It needs no backend and no image or
audio files: all art and sound are generated at runtime. Team Up (online
co-op) needs the small multiplayer server described below.

## Controls

| Action | Keyboard | Mouse | Touch |
| --- | --- | --- | --- |
| Move | WASD / arrow keys | hold left button (moves toward the cursor) | drag on the left side |
| Dash | Space / Shift / K | right click | DASH button or tap on the right side |
| Pause | P / Esc | pause button | pause button |

## How it plays

- About 100 pixels are scattered across the void. You can carry 20, and each one slows you a little (a full load is about 16% slower).
- Deposit them in the core zone. Each pixel restores a patch of the world, spreading outward from the center.
- Milestones at 25%, 50%, 75% and 100% transform the world:
  - 25%: vegetation and fireflies.
  - 50%: houses, towers and sparkling water. The Destroyer awakens.
  - 75%: street lamps, crystals, petals and the core's light beam.
  - 100%: the final restoration sequence.
- Each milestone below 100% also restores a lost life. While you are hurt, hearts appear around the map from time to time.
- Enemies:
  - **Chaser** (red) hunts you and steals up to 5 carried pixels. Dash into it to stun it and get them back.
  - **Glitch** (purple) moves erratically, teleports and corrupts restored tiles. Walk over corrupted tiles to repair them.
  - **Destroyer** (large, from 50%) cannot be stunned. It marks danger zones that erupt after a warning.
- Enemies speed up as the world heals. New ones arrive at set reconstruction thresholds, and new pixels spawn farther out and closer to danger.

### Game setup

Pressing PLAY opens a setup screen (choices are remembered, and Restart reuses them):

- **Time limit:** Off / 3 / 5 / 10 min. The HUD counts down, and the run ends with TIME UP if the world is not restored in time.
- **Pixels on map:** Few (60) / Normal (100) / Many (150) scattered at once.
- **Enemies:** None / Few / Normal / Many (the enemy roster in `src/systems/EnemyDirector.js`).

Records (high score, best survival time, fastest restoration, lifetime pixels),
settings and unlocked skins are saved in `localStorage`. Twelve skins can be
unlocked through achievements; nothing is ever sold. Ten come from solo play
(lifetime pixels, reconstruction, survival time, score, runs played, a full
restoration). Two come from online play: Void Walker (finish 3 Team Up or Rival
matches) and Onyx (win a Rival match). Unlock rules live in
`src/systems/Achievements.js`.

## Team Up (online co-op, 2–4 players)

PLAY → TEAM UP. Players enter a name, then either **Quick Match** (joins an open
public room or creates one) or **Create Private Room**, which gives a 4-character
code that friends type in to **Join**. The host starts the match once 2–4
players are in.

- The map has 3 restoration stations, and any of them accepts deposits.
- Restoration progress, score, victory and defeat are shared by the team.
- Chasers steal pixels, and glitches corrupt restored ground.
- The amount needed and the number of enemies scale with team size.
- A player who loses all 3 hearts goes **down** and drops what they carry.
  Teammates revive them by standing next to them for 2 seconds; more helpers
  revive faster. If everyone is down, the team loses.
- Every milestone (25/50/75%) heals everyone by one heart.
- **Room settings** (host only, shown to everyone): time 5/7/10 min or off,
  pixels few/normal/many, enemies none/few/normal/many. With no enemies there
  is no boss: restoring 100% wins.
- Station rings are **safe zones**, and **power-ups** appear there (see below).
- At 75% the **Null King** boss arrives. It marks hazard zones, summons chasers
  and slams. It is only vulnerable for a few seconds after a slam: dash into
  it then. Defeating it wins the match.
- A match lasts 7 minutes. Running out of time loses. The end screen shows
  team stats and per-player stats (deposited, revives, stuns, boss hits).

## Rival (online versus, 2–4 players)

PLAY → RIVAL. Same lobby flow as Team Up (Quick Match only matches Rival
rooms; a room joined by code keeps its own mode). Every player has their own
core in a corner of the map (2 players get opposite corners).

- **Deposit only at your own core.** Each deposit claims ground outward from
  your core in your colour. Void and corrupted tiles cost 1 tile credit; once
  borders meet, deposits take the **rival tiles nearest your core** at 2
  credits each. Cores' plazas can never be taken.
- **No hearts: one hit and you're out.** Getting knocked out sends you back to
  your core after 4 s (with a short spawn shield).
  - **By a rival:** they dash into you, or you walk into their tail. They take
    **all your pixels** onto their tail (past 40 the rest scatter).
  - **By a monster or hazard:** your pixels drop where you fell, for anyone
    to grab.
  - You're safe inside your own core (from dashes) and inside any core (from
    tails), while dashing, and just after respawning. A shield blocks one hit.
- **Snake tail.** The pixels you carry trail behind you as a tail drawn in your
  colour, and in Rival you can carry up to **40** (each pixel slows you less
  than in other modes, at most −25%). Dashing through a tail is safe and the
  first 2 tail pixels don't count. The server and the clients build the tail
  from the same `TailPath` in `shared.js`, so the tail you see is the tail
  that counts.
- **The Prism** spawns in the centre at half-time. It's heavy (slows you as
  much as a full load), drops when you're knocked out, and claims 12 pixels'
  worth of ground at your core.
- **Final 30 s:** every deposit claims double. Power-ups spawn in the middle of
  the map, not in homes. Enemies (default FEW) lean toward the leader.
- Walking over corrupted ground claims it for you.
- **Winning:** most territory when time runs out (3/5/7 min), or own 60% of the
  map for an instant domination win. A tie gets one 20 s sudden-death round,
  then it's a draw. If everyone else leaves, the last player wins by forfeit.
- Rules live in `RIVAL` in `src/net/sim/shared.js`; the simulation is
  `src/net/sim/RivalSim.js` (extends `TeamUpSim`), the client is
  `src/scenes/RivalScene.js` (extends `TeamUpScene`). Snapshots add tile
  ownership changes as `[tile, owner]` pairs, so bandwidth stays ~8 KB/s.

## Open World (online, persistent, up to 10 players per room)

PLAY → OPEN WORLD. One never-ending Rival world per room. It uses the same rules
as Rival: claims, snake tails, one-hit knock-outs and the Prism.

- **PLAY** puts you in the fullest healthy public room that still has space,
  and opens a new room only when every room is full. So 37 players end up in
  rooms of 10, 10, 10 and 7. Nobody is ever moved between rooms.
- **CREATE PRIVATE ROOM** gives a 4-letter code. **JOIN FRIEND** joins by code.
  Private rooms never receive quick-match players.
- **10 cores** are spread over the map. Joining takes a free one (your previous
  core if it's free). Up to 10 colours, one per player inside.
- **Your ground stays yours when you leave.** It's drawn grey while you're
  away and costs others only 1 credit per tile (2 while you're online). A room
  remembers up to 250 players. Past that, the absent player with the least
  ground is forgotten and their tiles return to the void.
- **Monsters:** 3 on the map at once (4 with 5+ players). Only **your own
  core** keeps you safe: monsters walk into other players' cores and empty
  cores and can knock you out there. A chaser whose target is safe at home
  wanders off instead of waiting at the door.
- **No timer, no winner.** A Prism appears 2 minutes in, and the next one
  4 minutes after each one is banked.
- **Leaderboards:**
  - Room leaderboard (top players by tiles, online or away) in the HUD and the
    in-game menu.
  - Global leaderboard across every room (each player's best room) in the
    lobby and the in-game menu, plus `GET /leaderboard`. Private room codes
    are never shown.
- **Reconnecting:** if your connection drops, the game retries automatically
  and puts you back in the same room. Your seat is held for 30 s, so a full
  room can't take it. A deliberate LEAVE frees the seat at once.
- **Identity:** the browser keeps a random private token (in its save data).
  The server stores only a SHA-256 hash of it, never the token. A second tab
  of the same browser joining the same room plays as a separate guest.
- **Capacity is strict:** players inside plus held seats never pass 10. Node
  runs each join check and seat assignment in one synchronous step, so
  simultaneous joins can't overshoot (tested with 25 at once).

### Persistence

There was no database before this mode. Open World rooms are saved as JSON
files with Node built-ins only (no new dependencies):

- `server/data/rooms/<roomId>.json` (set `LP_DATA_DIR` to move it). Each file
  holds the room id, code, public/private, map seed, world time, tile states,
  tile ownership, and every player's owner record (key hash, name, core,
  stats, best ground).
- **When it saves:**
  - every 10 s, if anything changed (dirty tracking, not every tick)
  - when a room empties
  - on SIGINT/SIGTERM
- Writes are atomic (temp file + rename).
- An empty room freezes and stays saved. On startup the server restores every
  room, and old codes keep working. Loose pixels, enemies and power-ups are
  not saved; they respawn.
- **Format:** the file has `format: 1` and the simulation part has
  `version: 1`. A file with an unknown version is skipped with a warning, so
  a future migration can read the old version and convert it.

### Safe homes and power-ups (solo and Team Up)

- Enemies cannot hurt you inside a home ring (the solo core or any Team Up
  station). They get pushed back to the edge and wait outside. Destroyer and
  boss zones are never placed on a home. Pixels are never in the home, so you
  still have to go out.
- Every 22–32 s a power-up orb appears inside a home. Walk into it to get:
  - **Magnet** (12 s): pixels in a wide radius fly to you.
  - **Speed** (10 s): +40% speed.
  - **Shield** (15 s): blocks the next hit completely.
- The active power and its remaining time show under the restoration bar.
  Orbs blink on the minimap.
- In Team Up the server spawns and grants power-ups. The speed boost is part of
  the shared `stepPlayer` code, so client prediction stays exact.

### Running the server

```bash
npm run server                  # ws://<host>:8787  (PORT=xxxx to change)
npm run dev                     # client; connects to ws://<page host>:8787
```

The client picks the server address in this order:
1. `?server=ws://host:port` in the page URL
2. `VITE_SERVER_URL` at build time, e.g. `VITE_SERVER_URL=wss://lastpixel.example.com npm run build`
3. the page's own host on port 8787

`GET /health` returns JSON with room and player counts. If the server can't be reached, the lobby says
so and solo play is unaffected.

### How the networking works

- **Authoritative server** (`server/`, Node + `ws`). The simulation runs at 30
  ticks/s, and the server owns all game state: movement, pickups, deposits,
  enemies, damage, revives, the boss and the timer. Clients send only inputs
  (move vector + dash, sequence-numbered) and the server validates them: rate
  limit, 4 KB message cap, at most 2 inputs per tick.
- **Snapshots** go out 15 times a second as compact JSON (about 500 bytes,
  about 8 KB/s per player in Team Up and Rival; about 1 KB, 15 KB/s per player
  in a full Open World room). The map is generated from the match seed on both
  sides, so only tile changes and pixel additions/removals are sent.
- **Client prediction + reconciliation.** Your own character runs the same
  `stepPlayer` code as the server (`src/net/sim/shared.js`). When a snapshot
  arrives, the client replays unacknowledged inputs and smooths away any small
  correction.
- **Interpolation.** Teammates and enemies are drawn 100 ms in the past,
  blending between snapshots.
- **Matchmaking** is in `server/Matchmaker.js` and is kept separate so it can
  be swapped out: quick match into public rooms, private rooms by code, and
  host migration when the host leaves.

### Deployment

CrazyGames hosts only static files. For the online modes to work in
production, deploy `server/` on any Node host that supports WebSockets (a small
VPS, Fly.io, Render, …) behind TLS (`wss://`), and build the client with
`VITE_SERVER_URL` pointing to it. Solo mode needs nothing extra.

Server checklist:

- **Node 20 or newer.** The server only needs `ws` (`npm ci --omit=dev`), then
  `npm run server`.
- **Environment:**
  - `PORT`: listening port (default 8787).
  - `LP_DATA_DIR`: where Open World rooms are saved. Put it on a persistent
    disk or volume; containers often lose their local files on redeploy.
  - `LP_ORIGINS`: comma-separated sites allowed to connect, e.g.
    `https://yourgame.com,https://www.crazygames.com`. Unset means any site.
  - `LP_DEBUG`: never set in production (it enables cheat commands for the
    tests).
- **Keep it running** with a process manager or the platform's restart policy
  (systemd, pm2, Docker `restart: unless-stopped`). On SIGTERM/SIGINT the
  server saves every Open World room before exiting; it also saves changed
  rooms every 10 s, so a crash loses at most 10 s.
- **One process only.** All rooms live in one process. Don't run several
  copies behind a load balancer: two players in the same room would end up on
  different machines.
- **Health check:** `GET /health` (room and player counts). `GET /leaderboard`
  returns the global Open World board.
- **Built in:**
  - limits: per-connection message rate and a 4 KB message size cap
  - a 20 s ping that drops dead connections and frees their seats
  - a tick guard: a failing room logs the error and keeps running instead of
    crashing the server

Measured cost (`node tests/openworld-load.mjs`, 10 players running for 5
simulated minutes): about 0.2 ms of CPU per tick out of a 33 ms budget, and
about 150 KB/s of outgoing traffic per full room. A small VPS holds many rooms.

Client build: `npm run build` produces `dist/` with Phaser in its own file
(`phaser-*.js`, about 320 KB gzipped). The game code itself is about 55 KB
gzipped, so after an update returning players mostly re-download just that.

### Not built yet

- **Rival vs CPU** (offline, against a bot) is next; Rival is online-only for now.
- **Lost World** (region adventure) is a later phase. The mode-select screen
  shows only modes that work.
- Team Up and Rival rooms live in memory: a server restart ends running
  matches, and a dropped connection returns you to the lobby. Only Open World
  rooms are persistent and support reconnecting.
- There are no accounts. Progression (skins, achievements) and the Open World
  player token stay in each player's browser storage; clearing it means a new
  Open World identity.
- One server process holds every room (no sharding across machines).

## Project structure

```
src/
  main.js              app state machine (menu / playing / paused / ended), Phaser config
  config.js            tuning constants, palettes, skins
  core/                Audio (Web Audio synth + adaptive music), Storage, Events bus,
                       Platform (CrazyGames SDK wrapper), Random (seeded RNG + noise)
  gfx/Textures.js      procedural pixel-art for every sprite, tile and effect
  world/               WorldMap (generation), Reconstruction (tile state + render),
                       Decorations, CoreZone, Ambient particles
  entities/            Player, enemies/ (Enemy base, Chaser, Glitch, Destroyer)
  systems/             Collectibles, EnemyDirector (difficulty + spawns), Hazards,
                       LifePickups, Input, RunState, Achievements
  scenes/              Boot, Menu (animated backdrop), Game (solo), TeamUp (online client),
                       Rival (online versus client, extends TeamUp),
                       OpenWorld (persistent rooms, extends Rival)
  ui/                  UI (DOM screens + HUD), TeamUpUI (lobby + end screen),
                       Minimap, TouchControls, PixelFont
  net/NetClient.js     WebSocket client
  net/sim/             shared.js (constants + deterministic player step, used by
                       both sides), TeamUpSim.js (authoritative match simulation),
                       RivalSim.js (territory versus, extends TeamUpSim),
                       OpenWorldSim.js (persistent 10-player rooms, extends RivalSim)
  entities/NetAvatar.js, NetEnemyView.js   interpolated views of networked players/enemies
server/
  index.js             HTTP + WebSocket server, message validation, rate limit
  Matchmaker.js        quick match (fills the fullest healthy room), private codes, global leaderboard
  Room.js              lobby → match lifecycle (Team Up or Rival), 30 Hz tick, snapshot broadcast
  OpenWorldRoom.js     persistent room: no lobby, full sync on join, held seats, saves
  Persistence.js       atomic JSON room files (server/data, LP_DATA_DIR)
tests/
  smoke.mjs            headless-Chrome end-to-end test of the whole game loop
  bot.mjs              autoplay bot for balance checks
  teamup.mjs           two real browsers vs the real server: lobby, sync, revive, boss, victory
  teamup-sim.mjs       headless bot matches (2/3/4 players) for Team Up balance
  rival.mjs            Rival end to end: lobby modes, claims, borders, checks, Prism, knock-outs, snake tail, ending
  rival-sim.mjs        headless Rival bot matches, territory invariants, scripted tail crashes
  openworld-server.mjs real WebSocket clients: matchmaking, concurrent capacity, private rooms,
                       isolation, reconnection, global leaderboard, persistence across a restart
  openworld-sim.mjs    headless: monster count, own-core safety, chasers leaving your door
  openworld-load.mjs   server cost and snapshot size with a full 10-player room
  openworld.mjs        Open World in real browsers: lobby, roster, sync, late join, leaderboards,
                       leaving, reconnecting, room full, second tab
scripts/
  android.mjs          Android build: web build + cap sync + debug APK / signed bundle
  make-icons.mjs       renders the app icon and splash art into assets/
assets/                icon and splash sources (Android sizes are generated from these)
android/               Capacitor Android project (MainActivity: fullscreen, keep screen on)
capacitor.config.json  app id, name and web folder for Capacitor
```

## Tests

```bash
npm run build
npm test                          # end-to-end smoke test (needs Google Chrome)
SHOTS=/some/dir npm test          # also save screenshots
node tests/bot.mjs                # real-time balance runs (RUNS=2 DURATION=300)
npm run test:teamup               # multiplayer end-to-end (starts its own server)
node tests/teamup-sim.mjs         # headless Team Up balance (MATCHES=3)
npm run test:rival                # Rival multiplayer end-to-end
node tests/rival-sim.mjs          # headless Rival balance + invariants (MATCHES=4 TIME=300)
npm run test:all                  # everything below, one after another
npm run test:openworld            # Open World: sim, server test, then browsers (needs a build)
node tests/openworld-load.mjs     # Open World server cost with a full room
```

`tests/teamup.mjs` runs the server with `LP_DEBUG=1`. That enables test-only
commands (teleport, set progress) so the test can reach the boss quickly.
Never set it in production.

Set `CHROME=/path/to/chrome` if Chrome is not at `/usr/bin/google-chrome`.
Set `SOFTWARE_GL=1` on machines without a GPU. Software rendering is slow, so
the timing-based checks may fail there.

## Android app

The Android app wraps the same web build with [Capacitor](https://capacitorjs.com)
8 (Capacitor 9 needs Node 24). The native project is in `android/`.

What the app adds (`src/core/Native.js`, `android/app/src/main/java/.../MainActivity.java`):
- fullscreen: status and navigation bars hidden, the screen stays on, landscape
  only (`android:screenOrientation` in `AndroidManifest.xml`)
- the back button acts like Escape (pause, close menus); on the main menu,
  press it twice to exit
- vibration on hits, knock-outs, milestones and wins (off when "Screen shake"
  is off)
- an icon and splash screen made from the game's hero: `npm run android:icons`
  renders `assets/*.png` (`scripts/make-icons.mjs`) and generates every size

In a browser none of this runs; the web build is unchanged.

Phones (web or app) also get:
- a canvas drawn at the screen's real pixel density (up to 3x, `RES` in
  `src/scenes/camera.js`), so pixel art and name tags stay sharp
- a closer camera (about 1.15x instead of 0.73x on a phone held sideways):
  bigger hero and pixels, a little less of the world on screen
- a compact HUD, menus and touch buttons on short screens (the
  `max-height: 500px` block at the end of `src/styles.css`)

### Tools (one time)

Install **JDK 21** and the **Android SDK** (platform 36, build-tools 36),
either with Android Studio or with the command-line tools. Then:

```bash
export JAVA_HOME=/path/to/jdk-21
export ANDROID_HOME=/path/to/android-sdk
```

### Building

```bash
npm run android:sync                                 # web build + copy into android/ (then open android/ in Android Studio)
SERVER=ws://192.168.1.20:8787 npm run android:apk    # debug APK for testing on your Wi-Fi
SERVER=wss://play.example.com npm run android:release  # signed bundle for Google Play
```

- `SERVER` is the multiplayer server baked into the app. Without it, solo
  works and online modes say the server can't be reached.
- `ws://` addresses (a test server on your own network, started with `npm run
  server`) work only in debug APKs. Release builds require `wss://`.
- Outputs: `build/the-last-pixel-debug.apk` (install with `adb install -r` or
  copy it to the phone) and `build/the-last-pixel.aab` (upload to Play Console).

### Testing on the emulator

```bash
sdkmanager "emulator" "system-images;android-36;google_apis;x86_64"
avdmanager create avd -n lastpixel -k "system-images;android-36;google_apis;x86_64" -d pixel_7
emulator -avd lastpixel -gpu swiftshader_indirect &
SERVER=ws://10.0.2.2:8787 npm run android:apk     # 10.0.2.2 = this computer, seen from the emulator
adb install -r build/the-last-pixel-debug.apk
```

Debug builds allow Chrome DevTools on the app's page: forward it with
`adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>` and open
`chrome://inspect`. The emulator draws with the CPU (about 12 fps); real phones
are much faster.

Screen cutouts: with Android System WebView 140 or newer, the page extends
under the camera cutout and keeps the HUD clear of it with the
`--safe-area-inset-*` values Capacitor sets. Older WebViews get a dark band
beside the cutout instead.

### Release signing

Create an upload key once and keep it safe (losing it means asking Google to
reset it):

```bash
keytool -genkeypair -v -keystore android/release.jks -alias lastpixel -keyalg RSA -keysize 2048 -validity 10000
```

Then write `android/keystore.properties` (both files are git-ignored):

```
storeFile=../release.jks
storePassword=...
keyAlias=lastpixel
keyPassword=...
```

Before each Play Store upload, raise `versionCode` (and `versionName`) in
`android/app/build.gradle`.

### Google Play checklist

- The app id is `com.thelastpixel.game` (`capacitor.config.json` and
  `android/app/build.gradle`). It can never change after the first upload, so
  set your own before publishing.
- Play Console: a $25 one-time developer account, a privacy policy URL (the app
  stores a player name, an anonymous player token and leaderboard stats), the
  Data safety form, a content rating questionnaire, a 512 px icon
  (`assets/icon-only.png` scaled down), a 1024×500 feature graphic and at least
  2 phone screenshots.
- New personal developer accounts must run a closed test with at least 12
  testers for 14 days before they can publish to production.

## Publishing on CrazyGames

1. Add the SDK script to `index.html` (a commented line is already in place):
   `<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>`
2. `npm run build`, then zip the contents of `dist/` and upload it.

`src/core/Platform.js` detects the SDK at runtime and calls only documented v3
methods: `init`, `game.loadingStart/loadingStop`, `game.gameplayStart/gameplayStop`
(around actual play, pauses and end screens) and `game.happytime` (on victory).
Without the SDK, all of these calls do nothing. The game pauses when the tab
is hidden or the window loses focus. The canvas resizes with the window, and the
build uses relative paths so it works from any folder.
# Last-pixel
