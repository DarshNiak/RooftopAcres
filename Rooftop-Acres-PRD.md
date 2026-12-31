# Rooftop Acres — Product Requirements Document (PRD)

> **Working title:** *Rooftop Acres* (by RTE — Roof Top Entertainment). Rename freely; the name appears only in `src/config.ts` (`GAME_NAME`) and the menu.
> **One-line pitch:** A light, cartoon, browser farming game where a group of friends share one farm career for life — real machines, real fields, a living market — that is just as good for a **2-minute lunch-break harvest** as for a **3-hour weekend session**, and where you **feel your friends' presence** every time you open it, even when they're asleep on the other side of the world.
> **Feel:** the machine-and-field depth of a farming simulator fused with the cosy, colourful, quick-reward loop of a mobile farm game. **Everything is original**: own name, art, characters, world. Those genres are mood references only — copy no names, art, sounds, UI or content from any existing game.
> **Document purpose:** this file must be enough to build the *entire* game (logic, data, graphics, sound, UI, multiplayer, save, tests, deploy) without any other source. When something is ambiguous, follow the **Design Pillars** (§1) in order.

---

## Table of contents

0. How to use this document
1. Vision & design pillars
1a. Design direction — driving-first co-op farm (amendment v0.6)
1b. Player-driven progression — no level locks (amendment v0.7)
2. Platforms, performance budgets, constraints
3. Technical architecture
4. World, map & time
5. Fields & crops
6. Machines & vehicles
7. Field work mechanics (coverage, auto-drive, manual drive)
8. Storage, logistics & selling
9. Economy (prices, money, loans, upkeep)
10. Contracts & orders
11. Animals
12. Production buildings
13. Buildings, farmyard & decoration
14. Hired workers & automation
15. Progression (Farm Level, stages, reputation, Farm Book)
16. Session design (quick visit vs long session) & Quick Jobs
17. Presence — feeling your friends without pinging them
18. Multiplayer (real-time co-op)
19. Save system (browser storage now, cloud-ready later)
20. Controls (portrait phone, landscape phone/tablet, PC)
21. UI — screens, layouts, components
22. Graphics & art specification
23. "Juice" — making every task satisfying
24. Audio specification (SFX, engine, ambience, music)
25. Onboarding & tutorial
26. Settings & accessibility
27. Data model (TypeScript)
28. Commands (the only way state changes)
29. Testing plan
30. Build, deploy, repository layout
31. Milestones / build order
32. Appendices (balance tables, string list, colour palette, glossary)

---

## 0. How to use this document

- **Build order:** follow §31 milestones exactly. Each milestone ends playable and tested.
- **Numbers:** every number in this document is a *starting balance value*. All of them live in `src/data/*.ts` files so they can be tuned without touching logic.
- **Determinism rule:** anything inside `src/sim/` must be deterministic (see §3.4). Rendering, audio and UI may do anything.
- **No external assets:** all graphics are drawn procedurally with Canvas2D and all audio is synthesised with WebAudio. No image, audio or font files are required (system font stack only). This keeps the game tiny and fully original.
- **Words:** "the farm" = one shared career save. "Farmer" = one registered friend in that save. "Host" = the device currently running the authoritative simulation.

---

## 1. Vision & design pillars

Pillars in priority order. When two pillars conflict, the higher one wins.

### P1 — Presence: "I opened the game and saw Yumpri had done this :)"
The farm remembers who worked it. Without chat or notifications, each player should feel their friends were here: replays of what happened while you were away, tyre tracks in their colour, signs on fields they sowed, machines parked where they left them, gifts at the gate, a quiet "thanks". (§17)

### P2 — Every task is satisfying
Every action produces a visible change, a sound, and a small reward. No dead moments, no laggy UI, no unexplained waiting. (§23)

### P3 — Great in 2 minutes, great in 2 hours
A quick visit (open → do one meaningful thing → close) must take 1–5 minutes and always feel worth it. A long session must have deep goals (planning, production chains, expansion, co-op contracts). No forced waiting timers to *keep* you away; no punishment for being away. (§16)

### P4 — Phone-first, portrait-friendly, truly cross-platform
Primary target: one-thumb portrait play on a phone browser. Equally good in landscape and on PC with mouse/keyboard. Installable to home screen (PWA). (§20, §21)

### P5 — Light & instant
Loads in under 2 s on 4G, under 400 KB gzipped, runs at 60 fps on a mid phone. Opens straight to the farm. (§2)

### P6 — Healthy, never toxic
No ads, no paid currency, no punishing streaks (only the gentle one in §1a.5), no "you missed X days", nothing dies or rots because you were busy. Time zones are a feature, not a problem.

---

## 1a. Design direction — driving-first co-op farm (amendment v0.6)

> Added 2026-12-10. Where this section disagrees with older text elsewhere in the PRD, **this section wins**. It reshapes M5, M7 and M8 (§31).

### 1a.1 The game in one line
A **driving-first co-op farm with light management**: you are in the cab from minute one; management (buying, selling, planning) is the light layer around the driving, not the other way round.

### 1a.2 Manual driving is the main way to play (M5)
- **From minute one.** The tutorial puts you in Old Rusty's cab; the first plough, sow and harvest are driven by hand. Tapping a field and pressing Go is no longer the default for a new player.
- **Controls:** rotating steering wheel + accelerate/brake pedals + attach/detach, raise/lower and equipment on/off buttons on phone; WASD + keys on PC (§7.4a). A F/R gear lever flips the gas pedal to reverse (v0.25.0). In a live session a second Old Rusty arrives once for the second farmer, and a friend can ride along and work the tool (v0.26.0). Vehicle-first (v0.27.0): fetch-and-hitch a tool from the tractor or tool card, take a hired job manual and resume auto from the cab.
- **Light physics, never a simulator:** weight and momentum (heavy machines start and stop slowly), car-like steering (turning radius from wheelbase, no turning on the spot), implements swing on the hitch and follow the tractor, simple collisions (fences, trees, buildings, other machines: soft stop + bump sound, no damage), body rock on starts, stops and rough ground.
- **Chase camera** behind and above the machine while driving, swinging smoothly with turns; pinch to pull it in/out; tap a button to drop back to the farm view.
- **Short field jobs: about 2–3 minutes each** for a starter field. Early fields, working widths and speeds are tuned to this (Field 1 plough currently takes ~4¾ min on auto and must come down). Bigger fields arrive later with bigger machines, so a job's time stays roughly constant as the farm grows.
- Auto-drive stays in the sim (it already works) and is reused for hired help below.

### 1a.3 Auto-drive becomes paid hired help
- **Bill** (the neighbour contractor) stays as early paid help: he harvests your first fields for a fee before you own a harvester.
- **Hired drivers unlock around level 2–3.** They use the existing auto-drive. You pay per job (or per game hour, §14). Use them to run two jobs at once, or to keep working while you are away.
- Hired help is always **slower and costs money**; driving yourself is the best value.

### 1a.4 Driving by hand earns more
- **"Hand-driven!" XP bonus** (+25% XP) on every job you drove yourself.
- **Perfect bonuses are easier by hand:** clean lines, few overlaps and no missed cells give a Perfect stamp and extra coins; hired jobs can never be Perfect.
- **Driving score on deliveries:** smooth driving, no bumps and fast-but-safe arrival give 1–3 stars and a tip.

### 1a.5 Why come back every day (10–15 minutes)
Friends mostly play **apart** and meet live about once a week, so each player must want to return daily on their own.
- **Something is always ready when you open the game:** crops and production run on 8–24 h timers, so a visit always starts with a harvest or a collection.
- **"While you were away" summary** of what grew, what hired help did, and **what your friends did** (§17.1).
- **3 daily tasks** of 3–5 minutes each, mostly driving ("Plough Field 3 by hand", "Deliver 2 trailers of wheat to the Mill"), plus a **daily chest** when all 3 are done.
- **Gentle login streak:** small rising reward for consecutive days, with **one free grace day**; missing more just resets quietly. No guilt messages. (P6 is amended: streaks are allowed only in this gentle form.)
- **Delivery runs and contracts** to the Mill, the Co-op and town: drive the trailer or truck there yourself for the driving score.
- **A reward roughly every 1–2 minutes** of play (coins, XP, a stamp, a chest, a level bar fill), and **the next unlock is always visible** ("Level 4: Seeder 3 m — 120 XP to go").
- **End-of-session "Coming up" panel** when you leave: what will be ready, and when ("Field 2 wheat ready in 9 h", "Chest in 2 tasks").
- **Seasons and weekly market events** ("Bakery week: flour +30%") keep the calendar moving.

### 1a.6 Together while apart (M7)
- **Friend journal** of who did what, with **hand-offs**: one friend ploughs, another sows, someone else harvests; each step shows who did it and thanks the next person.
- **Notes on fields:** leave a short note or sign ("sowed barley, harvest on Friday!").
- **Shared weekly farm goal** (e.g. "Sell 40 t of wheat this week") with a bar showing **who contributed** what; everyone gets the reward.
- **Optional notifications** (off by default): "Strenger7 harvested your field", "Team job is open".

> **Built in M7 (notes):** every sim event is turned into a farm-journal line by `record()` in `src/sim/presence.ts`, inside `step()` (and inside `catchUp`, before its events are folded), so the journal is deterministic and travels in the save (format v7, `state.presence`). The log keeps the last 1500 lines; machine routes are sampled every 3 s into tracks (6000 points) for the replay. Real time enters only through a `hello` command (on open, every minute, on return to the tab), which also starts each real-time week's goal. Hand-offs are read from consecutive `work`/`harvest` lines on one field by different farmers. Notes, thanks, gifts, keepsakes and "seen" are commands. The replay (`src/ui/replay.ts`) cuts the gaps between play sessions so it plays in 6–15 s. Notifications use the Notifications API only while the game is open in a hidden tab (no push server). Not built: a field time-lapse repaint during the replay, 3D wooden field signs (the existing 2D label carries the sign), "still warm" parked machines and machine nameplates.

### 1a.7 Weekly live session: special team jobs (M8)
- **Team jobs** are special tasks: a giant field, a big contract, or a seasonal event.
- **Only playable live** when **at least 50% of the farm's members are online, minimum 2**.
- **Roles:** combine, grain trailer, plough, truck — each player drives one.
- **Bigger team, bigger reward:** each extra friend adds about **+10%**.
- **The best rewards come only from team jobs:** rare machines, paint colours, trophies, big payouts.
- **Open for several days** (e.g. Friday–Sunday), so the group can find a time.
- **Prep counts:** prep work done earlier by friends who can't make it (ploughing the giant field, filling the seed store) counts toward their share.
- **"Plan a farm night":** a simple time vote and a reminder on the notice board (and as an optional notification).
- **Nothing normal is locked behind playing live:** levels, fields, ordinary machines and daily content are all reachable solo.

> **Built in M8 (notes):** sessions are **host-sequenced lockstep** (`src/net/session.ts`): the farm's opener is the host; every peer sends its commands to the host, which bundles everyone's commands per 10 Hz tick (`{k:'b', t, c:[[user, seq, cmd]]}`) and steps; guests step only on bundles, so all copies run the same commands in the same order. The host overwrites each command's `by` with the peer's user (no impersonation) and drops host-only commands (`catchUp`, `online`, `netKey`). A state hash every 50 ticks; a mismatch makes the guest ask for a fresh state (JSON, one message). **Driving is local:** a guest's own machine is simulated on the guest's phone (`src/net/predict.ts`, the same `moveDriven` physics) and sent as a `pose` command each 100 ms; the sim takes a pose as given for that machine (`drive.remote`) and does the field work for that stretch, so lockstep is kept while the driver never waits; the host plays each guest's poses one per tick from a jitter buffer (2–6 ticks, adaptive); the guest draws its own machine and freshly worked cells from the local copy; the guest plays the host's ticks at a steady pace (slightly faster when behind) instead of bursts. **The farm, not a player, is the session:** an online farm keeps one code for good (`state.netCode`); opening it probes the room (5 s) and joins whoever runs it, or runs it itself (after the offline catch-up) when nobody answers; the first prober wins ties. When the host leaves (bye, lost peer, or 10 s without ticks), the first farmer still in `state.online` takes over on the same transport with its own copy and the host's last announced save rev; the others rejoin it, and the new host keeps the old online list for 12 s so nobody's cab is freed. A host whose phone is hidden for 3 s hands over; any phone back after 8 s hidden reopens the farm. Two hosts of one farm settle by claim (more farmers, then earlier start): the loser reloads and joins. No server: a farmer without a copy can only join while someone is on the farm. Transport: Trystero (Nostr relays for signalling, WebRTC data channels, STUN only; room = 5-letter code, the code is the room password) loaded only when a farm is opened; `?local` uses a BroadcastChannel between tabs (tests, e2e). Join check: owner/member username + a PIN key stored on first join (`netKeys`, trust on first use). A guest saves the host's state as a **mirror** with the host's revision/lineage; if the guest's own copy is newer, the host is asked and can pull it; a forked copy is kept as a backup. **Team jobs** (`src/sim/team.ts`) rotate weekly (harvest the lent fields / the Mill Contract / the Sowing Bee), open Thursday–Sunday by real time, need `max(2, ⌈farmers/2⌉)` online for the finale, which must be hand-driven; prep (ploughing, the co-op seed store) can be done any time, solo or hired, and counts for whoever did it. Reward × (1 + 10% per farmer beyond two) + 20% of the seed store; a trophy; **Co-op Gold** machines unlock after 2 trophies. "Plan a farm night": 8 slots (Thu–Sun × day/evening) with a reminder. Save format v8 (`online`, `netKeys`, `team`, `trophies`). Not built: trophies drawn on the porch in 3D (they are listed in the team sheet), farmhouse lights for friends online, paint colours, a TURN relay (strict networks may fail to connect), an always-on server (the farm runs only while a farmer has it open; when nobody does, it catches up on the next open).

---

## 1b. Player-driven progression — no level locks (amendment v0.7, built in M5.9)

> **This amendment overrides every rule elsewhere in this document that gates content by Farm Level** (§15.1–15.2 level unlocks, §32 A "Level unlock table", level wording in §31, and any "unlocks at level N" text, e.g. hired drivers in §14). Where they disagree, §1b wins.

### 1b.1 The rule
- **No hard level locks anywhere.** Every machine, every crop the farm's machines can handle, every field and every service (hired drivers, Bill, Valley Freight, orders, deliveries) is open from day one.
- **Money — and loans — is the only gate.** If you can pay for it, you can have it.
- **No predefined career path.** The player chooses what kind of farm to build (a few fields worked by hand, a wide fleet with hired drivers, a delivery business, later animals or production); the game *reacts* to those choices instead of walking everyone through the same stages.
- **Content opens by owning things, not by level.** Buy a harvester → harvest tasks appear; buy a trailer → delivery tasks; build a barn → animals (M9); build a mill → production (M10); hire a worker → routines (M11). Crops that need a special machine (potatoes, beets, strawberries) come with that machine.

### 1b.2 Loans
- Loan limit = **¾ × farm value** (owned land at its price + machines at resale value) **+ 2 × the last 6 game days' income** (sales, deliveries, daily rewards, milestones), in steps of 5 000, never below **30 000**.
- Interest is **2% of the loan each 6-day season** (was 1%) on top of the daily machine/field upkeep, so a bad buy on credit hurts gently — never a game over (P6: money can go negative, which only blocks spending).

### 1b.3 Goals instead of "next unlock"
- The always-visible pill shows **the next goal**. The player may **pin** one goal — a machine, a field or a savings target — from the Shop, the Land list or the Goals sheet, and sees "🎯 Bramble Reaper 5 · 18 400 to go" with a progress bar, then "ready to buy!" (tap → shop / field card).
- The game **suggests** up to three sensible next goals from what the farm owns and how big it is (no harvester → a harvester; little land → a field; plenty of land → wider tools or a stronger tractor; no spreader → fertiliser; a savings target). Suggestions only — never forced, and playing with no goal pinned is fine.
- Shop and Land mark every item **"✓ can buy now"** or **"🐷 N to go"**, with a 🎯 pin button.

### 1b.4 Daily tasks and orders follow the farm
- Daily tasks come only from what the farm can do: hand-harvest needs an owned harvester, deliveries a trailer, till/sow the matching tools, selling something to sell. Sell/earn targets and coin rewards scale with **farm size** (1 + owned ha / 2, at most ×4), never with level.
- Orders ask for goods the farm grows or stores (fallback wheat/barley), sized to the farm.

### 1b.5 Milestones are history; XP becomes Reputation
- Level-ups are replaced by **farm milestones**: first harvest, first sale, first furrow, seeds in, first hand-driven field, first Perfect, first own-drive delivery, first order, first machine / field, debt-free, 10 / 50 / 250 ha worked, 10 000 / 100 000 / 1 000 000 L sold, 10 deliveries, 5 / 10 fields, 8 machines. Each is recorded once (day + farmer) as the farm's history, with a **small coin reward and/or a cosmetic farm title** ("Debt-free farm", "Grain merchants"…). **Milestones unlock nothing.**
- **XP/level stays only as a light Reputation score (⭐).** Earned as before (field work, selling, orders, daily tasks), shown in the top bar, gating nothing; it only scales daily-task and chest coins by +3% per level, capped at +30%. A reputation-up is a small toast, not a fanfare. *Why keep it rather than delete it:* every reward path already feeds it and saves already store it, and a slowly growing "how much we've done" number is pleasant — it lets loyal farms earn a little more each day without ever blocking a new one.

### 1b.6 Tutorial only at the start
- For the first ~10 minutes of a career (6 000 sim ticks) the pill is a **starter guide** — harvest the ripe wheat on F2 → sell some grain → plough F1 → sow a field — each step ticked off by doing it, in any order. After that (or once all four are done) the player is free; nothing else is scripted.

---

## 2. Platforms, performance budgets, constraints

| Item | Requirement |
|---|---|
| Browsers | Latest 2 versions of Safari iOS/iPadOS, Chrome Android, Chrome/Edge/Firefox/Safari desktop |
| Min devices | iPhone 11 / Android with 3 GB RAM / any 2018+ laptop |
| Orientation | Portrait **and** landscape on phones; UI re-lays out live on rotation |
| Frame rate | 60 fps target, 30 fps floor; sim runs independent of frame rate |
| First load | < 400 KB gzipped JS+CSS+HTML; interactive < 2 s on 4G |
| Memory | < 150 MB on phone |
| Save size | < 2 MB per farm (IndexedDB) |
| Network | Works fully offline for solo play (after first load, via service worker). Multiplayer needs internet. |
| Battery | When the tab is hidden: pause rendering and audio; sim pauses for solo play (catch-up on return, §4.4). Render at 30 fps when nothing is moving ("idle throttling"). |
| Input | Touch, mouse, keyboard. No gamepad required (optional later). |
| Hosting | Static files only (GitHub Pages). No server of our own. |

---

## 3. Technical architecture

### 3.1 Stack
- **TypeScript** (strict), **Vite** (`base: './'`), **Vitest** for tests, **Playwright** for browser tests.
- **Canvas2D** for the world, **DOM + CSS** for the HUD/menus (crisp text, accessibility, easy layout).
- **WebAudio** for all sound.
- **Trystero** (Nostr strategy, WebRTC data channels) for peer-to-peer multiplayer — same approach as Realm of Clans. A `BroadcastChannel` transport is used when the URL contains `?local` (two tabs on one machine, for testing).
- **IndexedDB** (via a tiny wrapper, no library) for saves; `localStorage` only for small settings.
- **Service worker** (hand-written, cache-first for the built assets) + `manifest.webmanifest` for PWA install.

### 3.2 Folder layout
```
src/
  main.ts                 boot, device detection (body.touch / body.portrait), menu
  config.ts               GAME_NAME, version, feature flags
  data/                   ALL balance data (crops, machines, buildings, animals, prices, levels, contracts, map)
  sim/                    deterministic simulation (no DOM, no Math.random, no Date)
    state.ts              GameState type + createFarm()
    rng.ts                mulberry32 seeded RNG stored in state
    fixed.ts              trig tables & deterministic math helpers
    tick.ts               step(state, commands[]) → state (mutates)
    fields.ts             field states, growth, coverage grid
    vehicles.ts           movement, pathing, implements, auto-drive
    economy.ts            prices, selling, loans, upkeep
    contracts.ts
    animals.ts
    production.ts
    workers.ts
    progression.ts        XP, levels, unlocks, farm book
    presence.ts           journal, traces, gifts, thanks, replay recording
    catchup.ts            offline catch-up (§4.4)
    commands.ts           command types + validation + apply
    hash.ts               state hash for desync detection
  net/                    lobby, transports, lockstep, resync
  save/                   IndexedDB store, serialize, migrate, export/import
  render/                 camera, iso projection, ground, sprites, particles, weather, day/night
  render/models/          procedural "box models" for vehicles/buildings/animals (§22.4)
  audio/                  engine synth, sfx recipes, ambience, music
  ui/                     hud, menus, cards, sheets, toasts, replay player, album, journal, settings
  input/                  touch, mouse, keyboard → intents → commands
tests/
```

### 3.3 Game loop
- Simulation: fixed **10 ticks per second** (`TICK_MS = 100`).
- Rendering: `requestAnimationFrame`; interpolates vehicle/animal positions between the previous and current tick (`alpha = timeSinceTick / TICK_MS`).
- Each tick: `step(state, commandsForThisTick)`. Commands are the **only** way state changes (§28).
- Solo: commands are applied on the next tick locally. Multiplayer: lockstep (§18).

### 3.4 Determinism rules (must be enforced by code review and tests)
1. No `Math.random`, `Date.now`, `performance.now` inside `src/sim/`. Randomness only from `state.rng` (mulberry32, seed stored in state, advanced deterministically).
2. No `Math.sin/cos/atan2/exp/pow/log` inside sim (engines may differ in the last bit). Use `fixed.ts`:
   - Headings are stored as integer **angle units 0..255** (256 = full turn) *or* as unit vectors.
   - `SIN[256]`, `COS[256]` tables built at startup from a fixed Taylor polynomial using only `+ - * /` (identical everywhere).
   - `Math.sqrt`, `Math.floor`, `Math.round`, `Math.min/max/abs`, + − × ÷ are allowed (IEEE-exact).
3. Money and all volumes are **integers** (coins, litres, pieces). Positions/velocities may be floats (only allowed ops).
4. Iterate collections in insertion/ID order only. No iteration over object keys whose order could differ; use arrays or `Map` created in a fixed order.
5. Wall-clock time enters the sim only through commands (`catchUp`, `joinFarmer`, etc.) stamped by the host.
6. A test (§29) runs the same command log twice and on a JSON round-trip of the state, asserting identical hashes.

### 3.5 State hash
`hash.ts` computes a 32-bit FNV-1a hash over a canonical subset (money, tick, all vehicle positions rounded to cm, field states, storage). Exchanged every 50 ticks in multiplayer.

---

## 4. World, map & time

### 4.1 World units
- 1 world unit = **1 metre**. Map size **1024 × 1024 m**.
- Ground grid for terrain/decoration: **8 m tiles** (128 × 128).
- Field coverage grid: **2 m cells** (§7.1).

### 4.2 Map layout ("Willowbrook Valley")
Hand-authored in `src/data/map.ts` as plain data (rectangles, polylines). Seeded procedural detail (trees, rocks, flowers) is generated from `map.seed` so every client sees the same world.

```
 N
 +----------------------------------------------------------------+
 | Forest (decor, later forestry)        Hills / windmills         |
 |   F21  F22  F23          F24      F25        F26               |
 |      ===== north road ===================================      |
 |   F15  F16  F17   [Riverside Mill]   F18   F19   F20          |
 |  ~~~~~~~~~~~~ river ~~~~~ bridge ~~~~~~~~~~~~~~~~~~~~~~~~~~~   |
 |   F9   F10   F11  ║  F12   F13   F14                          |
 |                   ║ main road                                   |
 |   F5  F6   [YOUR FARMYARD]  F7   F8      [Grain Co-op]         |
 |   F1  F2   (house,shed,silo) F3   F4                           |
 |      ===== south road ======== to Willowbrook Town ====>       |
 |                                [Town: Market, Dairy, Bakery   |
 |                                 buyer, Machine Dealer, Fair]   |
 +----------------------------------------------------------------+
```
- **26 fields** (F1–F26). Sizes from **48×32 m** (starter) to **192×128 m** (late). Each field has: id, rect (x, y, w, h, axis-aligned), price, soil bonus (−5%…+10%), unlock level.
- Starting owned: **F1 (48×32)** and **F2 (64×32)**.
- Field price formula: `price = round(area_m2 × 2.6 × (1 + soilBonus), to 100)`; e.g. 64×48 → ≈ 8,000.
- **Pastures** (fenced grass areas) P1–P4 next to the farmyard for animals.
- **Points of interest:** Farmyard (yours), Grain Co-op (buys grain/oilseeds), Willowbrook Town (Market Hall buys products, Dairy Buyer, Machine Dealer, Fairground for events), Riverside Mill (buys/sells flour; NPC), Lumber Yard (later).
- **Roads:** polylines with width 8 m. Vehicles drive 1.6× faster on roads.
- Decor: trees, hedges along field edges, fences, rocks, flower patches, ponds, power poles, a windmill, a scarecrow, mailbox at the farm gate.

### 4.3 Time
- **Game clock:** `day` (integer, starting 1), `minuteOfDay` (0–1439).
- **1 game day = 12 real minutes of active play** at 1× speed (1 game minute = 0.5 real s). So 1 tick (100 ms) = 0.2 game minutes.
- **Year = 4 seasons × 6 days = 24 days.** Seasons: Spring (days 1–6), Summer (7–12), Autumn (13–18), Winter (19–24).
- **Day/night** visuals: dawn 05:00–07:00, day, dusk 18:30–20:30, night. Night is pretty, never blocking (headlights, house lights, fireflies, stars).
- **Weather** (per day, from RNG, season-weighted): Sunny, Cloudy, Light Rain, Rain, Fog (morning), Snow (winter visual only). Weather **never blocks work**; rain gives +10% growth speed that day; it changes visuals and ambience.
- Seasons affect: prices (§9.2), "in-season" crop bonus (+15% yield when sown in its season, §5.2), visuals (grass colour, leaves, snow), animal output (small), event types. **No crop is forbidden in any season** (P6). Winter growth is 0.6× speed (a planning/production/animal season).

### 4.4 Time while nobody plays (offline catch-up)
Goal: a morning sow → lunch harvest works, but nothing bad ever happens while away.

- Save stores `wallClockSavedAt` (ms, written by host when saving).
- On load/host start, host computes `away = now − wallClockSavedAt` and issues a `catchUp { awayMs }` command.
- **Catch-up converts real time to game time at the offline rate:** `1 real hour away = 1 game day` (5× slower than active play), **capped at 3 game days per absence**. Ignored if `away < 2 min`.
- During catch-up (analytic, not tick-by-tick, must run in < 50 ms):
  - Crops grow (normal growth rules, incl. season multiplier of the days crossed).
  - Running jobs (§7.6) and workers (§14) finish their remaining work if time allows (pro-rated progress otherwise).
  - Animals produce, consuming food; **when food runs out production stops; nothing dies, nothing gets sick.**
  - Production buildings process inputs to outputs.
  - Sell trucks in transit arrive.
  - Prices advance by the days crossed.
  - Calendar advances (`day`, season).
  - **Never** decays: crops never wither, products never spoil, machines don't wear out from time.
- Catch-up writes a summary into the journal ("While the farm slept: Field 3 finished growing, 24 eggs collected…").
- Time speed setting (host only, long sessions): 1×, 2×, 3× (affects active play only).

---

## 5. Fields & crops

### 5.1 Field state machine
```
        +------------- harvest (grain/root) -------------+
        v                                                |
 [STUBBLE] --cultivate/plough--> [CULTIVATED] --sow--> [SOWN] -> [GROW1] -> [GROW2] -> [GROW3] -> [READY]
                                                     (fertilise any time between SOWN and GROW3, once: +30% yield)
 [GRASS fields]: [GRASS_SHORT] -> [GRASS_MID] -> [GRASS_READY] --mow--> [GRASS_SHORT] + windrows
 Anytime: "Convert to grass" (sow grass on CULTIVATED) / plough grass to get CULTIVATED.
```
- Each field also has: `crop`, `growth` (0..1 float within current crop), `fertilised` (bool), `sownBy` (farmer id), `sownDay`, `lastWorkedBy`, `yieldBonus`.
- **Stubble after harvest** of grain crops leaves optional **straw windrows** if the harvester's straw spreader is off (§6, §8.4).
- **Cultivate vs plough:** both produce CULTIVATED. Plough (deeper) gives +5% yield for the next crop and is required to turn grass back into cropland. Cultivator is faster (wider). Keeping both makes the choice interesting but optional.
- Rocks: none (no tedium). Weeds: none. Lime: none. (P3/P6: depth comes from economy and logistics, not chores.)

### 5.2 Crops (base data — `src/data/crops.ts`)

Growth days are game days at 1×. Yield in litres per m² before bonuses. Prices are base coins per 1,000 L (or per 1,000 kg for root crops; we use "L" for all bulk goods for simplicity). Unlock = Farm Level.

| Crop | Icon colour | Unlock | Growth days | Yield L/m² | Base price /1000 L | Best season | Seed cost /m² | Needs machine | Notes |
|---|---|---|---|---|---|---|---|---|---|
| Wheat | gold #E8C35A | 1 | 3 | 1.00 | 1,400 | Autumn sow → any | 0.08 | Seeder, Harvester (grain header) | Straw yes |
| Barley | pale gold #D9C27A | 1 | 3 | 1.05 | 1,300 | Spring | 0.08 | Seeder, Harvester | Straw yes |
| Oats | beige #CDBB8E | 2 | 3 | 0.90 | 1,550 | Spring | 0.07 | Seeder, Harvester | Straw yes, horse feed later |
| Canola | yellow #F2D640 | 4 | 4 | 0.60 | 2,600 | Autumn | 0.06 | Seeder, Harvester | Oil mill input |
| Corn | green-yellow #E3B23C | 6 | 5 | 1.30 | 1,250 | Spring | 0.10 | Planter, Harvester (corn header) | Pig feed |
| Sunflower | #F4B400 | 8 | 5 | 0.55 | 2,500 | Spring | 0.06 | Planter, Harvester (corn header) | Oil mill input |
| Soybean | #9DB35A | 10 | 4 | 0.55 | 2,900 | Summer | 0.07 | Seeder, Harvester | |
| Potato | brown #B07A45 | 12 | 4 | 4.00 | 380 | Spring | 0.25 | Potato planter, Potato harvester | Chips (later) |
| Sugar beet | #E8E0D0 | 14 | 5 | 5.50 | 290 | Spring | 0.20 | Seeder, Beet harvester | Sugar mill |
| Grass | #7CC45A | 1 | 2 (regrows) | 2.50 (as grass) | 120 (grass) / 600 (hay) / 0 sale silage | any | 0.03 | Mower (+ baler or forage wagon) | Regrows after mowing; no re-sowing |
| Strawberries* | red #E0464E | 16 | 3 (regrows 3×) | 0.80 | 3,200 | Summer | 0.40 | Planter, hand-pick (workers) | Special: harvested by "Picking crew" job |

\*Strawberries are a late-game "special crop" (one field max early) bridging to the jam kitchen.

**Yield formula on harvest:**
```
yieldL = area_m2 × crop.yield × (1 + soilBonus)
         × (fertilised ? 1.30 : 1.00)
         × (ploughedBeforeSowing ? 1.05 : 1.00)
         × (sownInBestSeason ? 1.15 : 1.00)
         × perfectBonus      // 1.10 if field coverage was ≥ 99% on every op (rewarding tidy work)
         × randomness        // 0.95..1.05 from RNG
rounded to integer litres.
```
"Perfect Yield ✨" toast shows when perfectBonus applies.

### 5.3 Growth
- `growth += dt_days / crop.growthDays × seasonMul × weatherMul` where `seasonMul = 0.6` in winter else 1.0, `weatherMul = 1.1` on rain days.
- **Growth pace (decided 2026-12-11, owner):** `× settings.growth` (1 Quick · ¼ Relaxed · ⅒ Slow · ½₀ Real time; wheat ≈ 36 min / 2.4 h / 6 h / 12 h), chosen by the farm's owner in ⚙️ settings (`setGrowth`). Below 1× the offline catch-up also grows crops through the real time away (up to 7 days); at Quick the 1 h = 1 game day (max 3) rule is unchanged. ⭐ Reputation stays as the light XP score. Tests: `tests/growth.test.ts`.
- Stages: growth < 0.25 → GROW1 (sprouts), < 0.5 → GROW2 (leafy), < 1.0 → GROW3 (tall/colouring), ≥ 1.0 → READY.
- Ready crops **wait forever** (never wither).

### 5.4 Field ownership & buying
- Buy from the field's map sign or the Land screen. Price shown; buying plays a stamp sound and a "SOLD → Ours!" sign animation; fence/hedge colour around the field turns to the farm's colour.
- Fields can be sold back at 80%.
- NPC fields you don't own show NPC farmers occasionally working them (ambient life, 1–2 NPC tractors) — visual only, no gameplay.

---

## 6. Machines & vehicles

### 6.1 Concept
- **Drivable vehicles:** tractors (pull one implement or trailer), self-propelled harvesters, a pickup truck (fast travel, small trailer), a telehandler/front-loader (moves bales/pallets).
- **Implements/tools:** attach to a tractor (plough, cultivator, seeder, planter, fertiliser spreader, mower, tedder (optional), baler, forage wagon, trailers).
- Horsepower rule: tractor `hp ≥ implement.hpNeeded`, else it can't attach (clear message "Needs 120 hp").
- Each machine has `brand` from our **fictional brands**: *Bramble Motors* (green), *Ironoak* (red), *Sunvale* (yellow), *Northfjord* (blue). Brands are only colour/name flavour.
- Every owned machine shows a **nameplate** with the buyer's gamertag ("Bought by Vortex, Day 41") — presence (§17).
- **People in the machines (2026-12-14, game v0.48.0):** a machine with someone at the wheel shows them sitting in the seat (`src/render/crew.ts`, `seatOf` in `src/render/models.ts`, `Farmer3D.sit`). You and friends sit in your own colours; a hired hand on a job or fetch run, Bill's crew and the freight drivers wear plain olive overalls and a khaki cap. Knees up, hands on the wheel turning with the steering, the body swaying in turns and the head looking into them, riding every bump with the machine; a farmer riding along sits beside the driver (standing on the platform of Old Rusty). A new face climbs in from the door side in about half a second; a hired hand climbs back out when the job ends. Seen through the glass of a cab, out in the open on Old Rusty. Render only: nothing in the sim or the save changes. (v0.48.1: drawn out to 450 m from the camera — the first cut hid them beyond 80 m, i.e. at every normal zoom.)

### 6.2 Machine list (`src/data/machines.ts`)

Speeds in m/s *of the simulation* (already gamified/fast). Working width in metres. Price in coins. Upkeep per game day.

**Tractors**
| ID | Name | Brand | HP | Max speed road | Price | Upkeep/day | Unlock lvl | Looks |
|---|---|---|---|---|---|---|---|---|
| t_rusty | "Old Rusty" | Ironoak | 70 | 7.0 | owned at start (sell 1,500) | 10 | 1 | faded red, rust patches, smoke puff on start, rattles |
| t_small | Bramble 90 | Bramble | 90 | 8.0 | 24,000 | 20 | 2 | small green |
| t_mid | Ironoak 140 | Ironoak | 140 | 9.0 | 58,000 | 40 | 5 | red, bigger wheels |
| t_big | Northfjord 220 | Northfjord | 220 | 10.0 | 115,000 | 70 | 9 | blue, dual rear wheels |
| t_huge | Sunvale Titan 400 | Sunvale | 400 | 10.5 | 260,000 | 120 | 15 | yellow, articulated, 8 wheels |

**Harvesters (self-propelled)**
| ID | Name | HP | Tank L | Unload L/s | Price | Upkeep | Unlock | Headers |
|---|---|---|---|---|---|---|---|---|
| h_small | Bramble Reaper 5 | 180 | 4,000 | 400 | 42,000 | 40 | 3 | grain 4 m (incl.), corn 4 m (+9,000) |
| h_mid | Ironoak Harvest 7 | 300 | 9,000 | 700 | 125,000 | 80 | 8 | grain 7 m, corn 6 m (+16,000) |
| h_big | Northfjord Colossus | 480 | 15,000 | 1,000 | 290,000 | 140 | 14 | grain 10 m, corn 8 m (+24,000) |
| h_potato | Sunvale Spud-2 | 200 | 6,000 | 500 | 95,000 | 60 | 12 | 2-row (3 m) |
| h_beet | Sunvale Beetmaster | 300 | 12,000 | 800 | 160,000 | 90 | 14 | 3 m |

**Implements**
| ID | Type | Width m | HP needed | Work speed m/s | Price | Unlock |
|---|---|---|---|---|---|---|
| p_small | Plough | 3 | 60 | 3.5 | owned (sell 800) | 1 |
| p_mid | Plough | 5 | 120 | 4.0 | 18,000 | 6 |
| p_big | Plough | 8 | 200 | 4.2 | 42,000 | 11 |
| c_small | Cultivator | 4 | 70 | 5.0 | 7,500 | 2 |
| c_mid | Cultivator | 7 | 130 | 5.5 | 21,000 | 6 |
| c_big | Cultivator | 12 | 260 | 6.0 | 55,000 | 13 |
| s_small | Seeder | 3 | 60 | 4.5 | owned (sell 700) | 1 |
| s_mid | Seeder | 6 | 120 | 5.0 | 26,000 | 5 |
| s_big | Seeder | 12 | 240 | 5.5 | 68,000 | 12 |
| pl_small | Planter (corn/sunflower/strawberry) | 4 | 80 | 4.5 | 16,000 | 6 |
| pl_big | Planter | 9 | 180 | 5.0 | 48,000 | 12 |
| pp | Potato planter | 3 | 110 | 3.5 | 36,000 | 12 |
| f_small | Fertiliser spreader | 12 | 50 | 6.0 | 4,500 | 2 |
| f_big | Fertiliser spreader | 24 | 110 | 7.0 | 19,000 | 9 |
| m_small | Mower | 3 | 50 | 5.5 | 6,000 | 1 (unlock with grass) |
| m_big | Mower (triple) | 9 | 140 | 6.0 | 32,000 | 8 |
| b_round | Round baler (hay/straw) | 2.5 pickup | 80 | 4.0 | 22,000 | 4 |
| fw | Forage wagon (grass → silage/feed) | 2 pickup, 30,000 L | 120 | 5.0 | 34,000 | 7 |
| tr_small | Trailer | — | 50 | — | owned (cap 6,000 L) | 1 |
| tr_mid | Trailer | — | 100 | — | 14,000 (cap 16,000 L) | 4 |
| tr_big | Auger wagon (unloads into trailers/silo fast) | — | 160 | — | 38,000 (cap 24,000 L) | 10 |

**Utility**
| ID | Name | Use | Price | Unlock |
|---|---|---|---|---|
| u_pickup | Farm Pickup | fast travel 14 m/s on road, small trailer 2,000 L / 1 pallet | 18,000 | 3 |
| u_loader | Telehandler | carries bales/pallets (2 at a time) | 29,000 | 4 |

### 6.3 Machine condition
- Simple **"Shine"** value 0–100 for fun, not punishment: machines get dusty/muddy visually as they work (dirt overlay). Wash at the farmyard washing bay (a satisfying 3-second spray mini-action) for +1 XP and a sparkle. Dirt has **no gameplay penalty** — it's pure satisfaction and presence ("Hsay washed Old Rusty ✨").
- No breakdowns, no fuel management (P3/P6). Running cost is abstracted into **upkeep/day** (§9.5) and a small **per-job running cost** (§9.5).

### 6.4 Buying, selling, leasing
- Dealer screen in town (or Shop button anywhere; delivery drives in from the south road to the farmyard).
- **Lease** for one job: 8% of price + 2% per game day, returned automatically after the job (great for trying a big machine at a big contract).
- Sell at 60% of price (Old Rusty can't be sold below 1,500 — and selling it shows a sentimental confirm "Say goodbye to Old Rusty? 🥲").

---

## 7. Field work mechanics

### 7.1 Coverage grid
- Each field rasterised into **2 × 2 m cells** (starter 48×32 → 24 × 16 = 384 cells; largest 192×128 → 6,144 cells).
- Per operation (cultivate, plough, sow, fertilise, harvest, mow, collect windrow), a `Uint8Array` coverage mask is kept for the field while the op is in progress.
- When an implement is **lowered and moving**, the sim marks every cell whose centre lies inside the implement's working rectangle (width × 2 m deep, behind/in front of the vehicle per implement type). Computation with vector math only (no trig): working rect = vehicle position + heading vector × offset, side vector × ±width/2.
- **Visual:** each covered cell immediately changes appearance (§22.6), giving the striped "painting the field" satisfaction.
- **Completion:** at **≥ 97% coverage** the op auto-completes: remaining cells "sweep-fill" with a quick shimmer animation (0.6 s) and the field transitions state. Coverage ≥ 99% across ops sets `perfect=true` for the yield bonus.
- Progress % shown on the field label and the active job chip.

### 7.2 Units in the sim
- Vehicles: `pos {x,y}`, `dir {x,y}` (unit vector), `speed`, `targetSpeed`, `path: Waypoint[]`, `mode: idle|driving|working|unloading|parked`, `driver: farmerId|workerId|null`, `implementId?`, `trailerId?`, `tankL`, `cargo`.
- Turning: max turn rate per tick depends on speed (approx radius 6–10 m). Rotation of `dir` uses `fixed.ts` small-angle rotation (`rot(dir, ±k)` with precomputed cos/sin for k).
- Collisions: vehicles have circle radius; simple separation steering vs other vehicles and buildings (no physics engine). Vehicles never get stuck: if blocked for > 3 s, they ghost through (alpha 0.6) until clear.

### 7.3 Auto-drive (the default way to work a field)
Player flow: tap field → action card → tap **"Plough"** (game picks the best owned free machine combo and shows it, e.g. "Old Rusty + Plough 3 m · ~1m 40s") → tap **Go**.
1. **Route to field:** A* on a navigation graph = road polylines (nodes every 16 m) + field gate points + farmyard nodes; off-road straight segments allowed across open grass/owned fields with 1.0× cost (roads 0.6× cost).
2. **Lane plan (boustrophedon):** along the field's **long axis**; lane spacing = `width × 0.95` (5% overlap for no gaps); first lane at `width/2` from the edge; headland U-turns rendered as 5-point arcs outside the field by `radius` (allowed, looks natural).
3. **Pure-pursuit following:** look-ahead 4 m; implement lowers at lane start, raises at lane end (with clunk SFX).
4. **Finish:** park at the field gate, implement raised, or return home if the "Return when done" toggle is on (default on for workers, off for players).
5. **Estimated time** = route length / road speed + total lane length / work speed + turns × 2 s. Displayed before starting.

**Target durations (design rule):** with the *appropriate-tier* machine for the field size, every field op takes **60–180 s real time** at 1×. Starter field F1 with Old Rusty + 3 m plough: 48×32 m → 11 lanes × 48 m / 3.5 m/s ≈ 151 s + turns ≈ 2m 50s; with cultivator 4 m at 5 m/s ≈ 1m 25s. (Encourages the first purchase: cultivator 7,500.)

### 7.4 Manual drive (optional, for people who enjoy driving)
- **PC:** select vehicle, press `E` to enter; WASD/arrow keys steer; `Space` raise/lower implement; `Q` leave; `Shift` hold for speed boost on roads.
- **Phone:** "Drive" button on the vehicle card → on-screen **thumb joystick** (bottom-left in landscape, bottom-centre in portrait) + raise/lower button. Joystick direction = desired world direction (relative to camera), vehicle turns toward it.
- Manual driving works the field the same (coverage grid). A tidy manual job gets **+10% XP** ("Hand-driven!") to reward it.
- Manual input is sent as commands every tick while held (`drive {vid, ax, ay, lower}`), deterministic.

#### 7.4a Manual drive controls (amendment, v0.4 — built in M5)
Replaces the controls above where they differ.
- **Entering:** select a vehicle → its card has a **🕹️ Drive** button → drive mode (camera follows, HUD switches to the driving controls). A **Leave** button (PC: `Q`/`Esc`) returns to normal play; the vehicle stays where it is.
- **Phone:** a round **steering wheel** that you **rotate** with your thumb like a real wheel (it spins with your finger around its centre, up to about 1½ turns each way, and springs back to straight when released; the wheel's angle sets the steering angle) on one side, **accelerate** and **brake** pedals on the other (brake held while stopped = reverse). Action buttons: **Attach / Detach** implement (when one is close behind), **Raise / Lower** implement, **Equipment on / off** (e.g. seeder, harvester header). Layout mirrors for landscape vs portrait.
- **PC / laptop:** `W`/`S` accelerate / brake-reverse, `A`/`D` steer (arrow keys too); `Space` raise/lower; `F` equipment on/off; `G` attach/detach; `Shift` road boost; `Q`/`Esc` leave. On-screen buttons show the keys.
- Work only happens on a field the farm owns with the implement lowered **and** switched on; it paints the coverage grid like auto-drive.


> **Added — straight-line assist (2026-12-15, game v0.49.0):** like GPS auto-steer, the wheel holds a straight row while you work a field by hand (`src/ui/autosteer.ts`). It engages on one of your fields with the tool working (plough/cultivator down, seeder/planter, spreader, combine header), moving forward, the wheel let go and the heading within 15° of the field’s long axis; it picks the nearest row on the hired drivers’ lane grid (`laneOffsets`, width × 0.95) and steers onto it by pure pursuit about the machine’s turning point (look-ahead max(5 m, 1.6 s)), at most 60 % lock. Turning the wheel past 8 % hands it back to you (headland turns are yours); reversing, raising the tool or leaving the field drops it, and so does being pushed more than 40° off. It runs on the phone only — it sets the steer the cab sends with `drive` (in whole percent, finer than the hand wheel’s steps of 5), like cruise control — so the sim, saves and co-op copies are unchanged. A faint ribbon marks the row edge to edge (v0.49.1 tried a green dotted line just ahead of the nose; its dashes crawled with the tractor, so v0.49.2 went back to the ribbon); the 📏 Straight button by Cruise (key Z) and ⚙️ Settings → Steering switch it on/off (default on).
### 7.5 Harvesting specifics
- Harvester fills its tank at `areaRate × cropYield` per tick. Tank gauge on the vehicle (§22) and in the card.
- When the tank reaches 100%: auto-drive pauses; three options appear on the job chip: **"Unload to trailer"** (if a tractor+trailer is assigned — it drives alongside, pipe swings out, grain stream), **"Go to silo"** (drives to farmyard silo, unloads, returns, continues), **"Sell now"** (drives to Grain Co-op, sells at current price, returns). Default for workers is "Go to silo". Players can set a **default** per farm.
- Early game (no harvester owned — since v0.41 every farm starts with an old combine, so Bill is a choice, not a need): **Contractor harvest** — tap "Hire contractor": an NPC harvester (*Bill's Harvest Co.*) arrives, harvests with full visuals, delivers grain to your silo. Fee **25% of the crop** (taken as litres). Unlocks automatically before level 3 so the first harvest happens in the first 10 minutes.
- Straw: after grain harvest, if the harvester's **straw toggle** is "windrow" (default off until baler owned), straw windrows appear (rows of light yellow strands). A baler collects them into round bales (1 bale per 4,000 L straw; 1 bale = 4,000 L value). Bales must be carried (telehandler) to the barn or sold.

> **Built — grain volume (2026-12-13, game v0.41.0, `src/sim/grain.ts`):** every container holds so much and no more, with a fill bar on the drive screen, the machine card and above the machine. Harvester tanks: old starter combine 3 500 L, Reaper 5 4 000 L, Harvest 7 9 000 L, Colossus 15 000 L. Trailers: 6 000 / 16 000 / 24 000 L. Seed hoppers: 80 L (4 m seeder) to 900 L (9 m planter), at 0.02 L/m² (planters 0.05). Fertiliser tanks: 100 / 400 L at 0.01 L/m². A full combine stops cutting until grain comes out; the last strip of a field must fit in the tank too. **Unload** (hand driving): the pipe swings out and pours at the combine's unload rate into a trailer alongside it (2.5–10 m to either side, same grain or empty, up to the trailer's capacity) — the combine can keep cutting meanwhile — or into the silo within 12 m. Unloading at the silo is no longer automatic. A trailer **tips** its load into the silo at 1 500 L/s (**Tip**), or is driven to the Mill / Co-op / town to sell as before. Seeders / planters / spreaders empty as they work by hand and stop when empty; **Fill** at the silo tops them up. Seed is free there, because it is still paid when a field is started. Fertiliser costs 8 coins a litre (≈ 0.08 coins/m² for +30% grain). Hired drivers bring their own seed and fertiliser (charged up front, as before). Load weight: grain in a trailer or hopper counts 0.75 kg/L on the rig the tractor pulls (slower to accelerate, slower on soil); a combine's own tank adds nothing. Each field's grain is fixed by its area × crop yield × soil × fertilised (+30%) × ploughed (+5%) (×0.95–1.05 at harvest), shown on the field card while it grows. **Fertilising** is now a real field op (`fertilise`): spreader on worked ground or a growing crop, once per crop, by hand or hired. **Every farm owns an old combine** (*Bramble Reaper 3 (old)*, free, sells for 3 000, upkeep 15/day); saves from before get one if they have no harvester. Bill's Harvest Co. is still for hire. Save format 14.

> **Built — silo view and grain picker (2026-12-14, game v0.43.0):** tapping the farmyard silo opens a **🏚️ Farm silo** sheet: how full it is, every grain in it in litres (with its share of the silo), root crops in the barn, and grain still sitting in combine tanks and trailers. Tapping a grain opens it in the Market to sell. When you tap **📦 Load** at the silo with an empty trailer and more than one grain stored, a **"Which to load?"** picker lists each grain with its litres (and marks the ones an order wants). With only one grain, or a trailer that already holds some, it loads straight away. Sheets opened by tapping the world no longer close at once from the same tap.

#### 7.5a Mud holes (built 2026-12-13, game v0.42.0, `src/sim/mud.ts`)
Not mud everywhere: each farm has **12 fixed mud holes** (radius 4.5–7 m) on the grass just off field edges: 8 always there, 4 only on wet days (rain or drizzle today or yesterday). They are never on roads, fields, pastures, yards or gates, and are the same for every player on the farm. They are drawn as dark shiny mud with grey puddles.
- **Sinking:** a machine you are driving yourself that crawls through a hole (under 1 m/s) sinks: the wheels go down into the mud (up to ~0.4 m), and the whole rig is slowed by mud drag. A light, empty tractor kept moving goes through; a loaded rig that slows down sinks in about 2½ s and is then **stuck for good**: no gear, no rocking and no emptying the trailer gets it out. The wheels spin in place and throw mud, and a red "🪢 Stuck!" tag shows above it.
- **Towing out:** drive another machine up to within 14 m, tap **🪢 Tow** (a rope is drawn, sagging when slack) and drive gently away. If the tower can pull it, the stuck machine comes up out of the mud in about 2½ s and is dragged out behind at walking pace. Then the rope comes off. Pull needed = 0.25 × rig weight; pull given = engine force in its gear (Low gear ×2), no more than its tyres grip on grass (0.6 × weight). A friend giving gas in the stuck machine adds half its own pull. Too weak = the rope just strains; the hint suggests Low gear, a bigger tractor, unhitching the trailer, or a friend at its wheel. Example: a small tractor in Low gear can pull out Old Rusty with a full 6 000 L trailer; Old Rusty can't pull out the combine.
- **Neighbour tow:** so nobody is ever stuck for good, **📞 Call · 2 500** (drive screen or machine card, with a "Sure?" confirm) has a neighbour drag it out at once. It is charged even if money goes negative.
- Hired drivers and auto-drive never get stuck, and a stuck machine can't be hired out until it is free. Co-op: the side that drives the machine works out sinking and towing, as for other driving effects. Mud state and ropes are part of the save and the sync hash.

### 7.5b Fields worked patch by patch (amendment v0.44.0)

> **Built — independent fields and machines (2026-12-14, game v0.44.0).** A field is no longer worked as one job. Every 1 m × 1 m cell keeps its own ground (stubble, cultivated, ploughed, planted), fertiliser, plough bonus and planting. A machine with its tool lowered works exactly the cells under it, the way FS19 does: plough a strip, sow that strip, and only that strip grows. Crops sown at different times are separate plantings, growing on their own clocks, and a combine cuts only ripe cells. Yield is worked out per cell.
>
> - **Field card is status only.** The Plough / Cultivate / Sow / Fertilise / Harvest buttons are gone. The card lists the field's parts (e.g. "Stubble 55 % · Wheat growing 45 %"), each crop's growth and time to ripe, who sowed it, and the grain to come. It keeps **🤝 Hire Bill** / **🍓 Send the pickers** when something is ripe, the team-job button, notes, and Follow / Stop while a hired driver is on the field.
> - **Hired drivers** are started from the cab's **🧑‍🌾 Auto** button or the vehicle card's **Auto-work this field**. They do only the cells that still need that op and charge only for those. Taking over a hired driver ("Take it manual") ends their job and keeps what they did.
> - **Hand work** pays fuel and seed per m² as you go, and gives XP per m². "Perfect" (little overlap) still gives +10 % grain. A field counts as done (`fieldDone`, daily tasks, milestones) when every cell is done for that op.
> - Ploughing only works stubble, cultivated or grass cells: a ploughed cell is not ploughed again, and a growing crop is left alone.
> - The cab shows how much of the field is done for the tool you have lowered.
> - **Saves:** format 15. Migration 14→15 gives every owned field cells from its old state; a hired job's covered strips become real cells and the driver carries on with the rest; paused hand jobs are dropped (their work is already in the cells). The old one-word field state is still kept as a summary.
> - The first-steps guide's plough and sow steps also finish once a fifth of Field 1 is done, so working part of a field never leaves it stuck.
> - **Rollback:** the job-based version (v0.43.1) is kept on branch `claude/backup-job-fields-v0.43.1`, with one extra step there that opens format-15 saves (each field keeps its summary state, the per-cell detail is dropped; hired jobs carry on). Plain v0.43.1 would treat a v0.44 save as damaged and fall back to an older backup, so roll back to that branch, not to the v0.43.1 commit.

> **Built — fertiliser you can see (2026-12-14, game v0.45.0):** fertilised cells render darker with pale pellet specks on bare soil; a fertilised crop is ~28 % taller and denser, deep green while growing and a richer gold once ripening (a second per-cell texture beside the look mask). The field card tags each part "🧪 fertilised" / "🧪 N % fertilised", says the share fertilised and the litres it adds (with their market value), what spreading the rest would add and cost (pointing to the Shop when the farm has no spreader), and the last harvest records the litres that came from fertiliser (`harvest.fertL`). The effect itself is unchanged: ×1.3 grain per fertilised cell (§5.2) — on wheat about 0.42 coins of grain per m² for 0.08 coins of fertiliser.

> **Changed (v0.45.1):** the floating fill gauges (grain tanks, trailers, hoppers) show only over the machine the player on this screen drives and whatever is hitched to it; any machine's fill is on its card when tapped, and in the cab HUD.

### 7.6 Jobs (persistent, survive closing the browser)
A job = `{id, kind, fieldId, vehicleIds, driver: farmerId|workerId, progress, startedBy, startedAtTick}`.
- If the browser closes mid-job, the job is saved. On the next load the **catch-up** (§4.4) finishes it if enough offline time has passed (remaining time × 1.0), else pro-rates coverage.
- The farmer who started the job gets the credit in the journal even if it finishes offline ("Yumpri's ploughing on Field 2 finished overnight").

---

## 8. Storage, logistics & selling

### 8.1 Farmyard storage
| Storage | Holds | Start capacity | Upgrades |
|---|---|---|---|
| Silo | grain/oilseeds/corn (each fill type separately, shared capacity) | 40,000 L | +60,000 (25,000), +150,000 (70,000), +400,000 (180,000) |
| Root store | potatoes, beets | — | build at lvl 12: 120,000 L (60,000) |
| Barn | bales (hay/straw), pallets (products, seed, fertiliser) | 20 slots | +20 (15,000), +40 (35,000) |
| Silage bunker | grass silage | — | build at lvl 7: 80,000 L (30,000) |
| Liquid tank | milk | built with dairy cows | — |

### 8.2 Inputs you buy
- **Seeds & fertiliser** are bought automatically when a job starts (cost added to job cost, shown before Go). No pallet tedium. (Late-game option "Buy in bulk at −15%" stores seed pallets in the barn.)
- Animal feed bought from the shop if you don't produce it.

### 8.3 Selling (two ways — quick & optimised)
1. **Quick Sell (from storage, anywhere):** Market screen → pick good → slider amount → "Sell". A **delivery truck** (*Valley Freight*) drives out of the farmyard down the south road with the load; coins arrive when it reaches town (≈ 20–40 s real time; instant visual coin trail). Price = current price × **0.95**.
2. **Deliver yourself:** drive a trailer/harvester to a selling point: price × **1.00**, plus **+5% Fresh Delivery bonus** if delivered within the same game day as harvest. For long-session players who like logistics.
- Selling point prices differ (each buys a subset, ±10%); the Market screen shows the **best price** with a 📈 tag.

### 8.4 Fill types (all goods) — `src/data/goods.ts`
`wheat, barley, oats, canola, corn, sunflower, soybean, potato, sugarbeet, grass, hay, straw, silage, strawberry, eggs, milk, wool, pork, flour, bread, cake, butter, cheese, oil, sugar, fabric, jam, manure (internal)` — each with icon (drawn procedurally), colour, unit (L / pcs / bale / pallet), base price, storage type.

---

## 9. Economy

### 9.1 Money
- One **shared farm wallet** (default). Option at farm creation: "Separate wallets" (each farmer has their own wallet; land and buildings are owned by the farm; machines are shared; earnings go to the farmer who sold). Default and recommended: shared.
- Start money: **6,000**. Start loan: **10,000** (already taken, explains the story: "we pooled our savings and took a small loan").
- Money is integer coins; display with thin space thousands separator and a 🪙-like coin icon (drawn).

### 9.2 Prices
Per good, per selling point, recomputed once per game day (deterministic):
```
p = base × seasonMul[good][season] × trend × eventMul
trend: mean-reverting random walk, stored per good, step each day:
   trend += (1 − trend) × 0.25 + rng.gauss-ish(±0.06)   (clamped 0.75..1.30)
   (gauss-ish = (r1+r2+r3)/3 − 0.5, scaled)
eventMul: 1.0, or a demand event: "Bakery festival in town! Flour +40% for 2 days"
```
- `seasonMul` example: grains 1.10 in winter/spring, 0.90 right after harvest season (summer/autumn); milk 1.05 winter; strawberries 1.25 off-season.
- **Price history chart** (last 24 days) per good with "Today ●", and a "Best in 30 days" badge — this tiny trading game is a long-session hook.
- **Price alerts (optional, in-game only):** star a good; journal entry when it beats your target. No push notifications.

### 9.3 Costs per job
- Running cost (fuel/wear abstraction): `area_m2 × 0.02` coins for tillage, `× 0.015` seeding/fertiliser spreading (+ input cost), `× 0.03` harvesting. Shown in the job confirmation ("Cost 96 🪙").
- Seed cost: `area × crop.seedCost`. Fertiliser: `area × 0.04`.

### 9.4 Loans
- Max loan = 50,000 + 25,000 × FarmLevel. Borrow/repay in steps of 5,000. Interest **1% per season**, charged at season start. No forced repayment, no bankruptcy: if money < 0 after interest, it simply goes negative (shown in red) and purchases are blocked until positive.

### 9.5 Upkeep
- Each owned machine: upkeep/day from table. Each building: upkeep/day (table §13). Fields: 0.002 × area per day. Charged at 06:00 each game day. Shown in the Finance screen.
- **Offline days** (catch-up) charge upkeep at 50% (we don't want people to come back to big minus numbers).

### 9.6 Finance screen
Income/expense by category for Today / This season / This year / All time, bar chart, money over time line, "Top earner this week: Yumpri 🌾" (fun, §17).

### 9.7 Economy targets (balance sanity)
| Point in career | Typical real play time (cumulative, active) | Money/value |
|---|---|---|
| First harvest sold | 10 min | +2,000 |
| First purchase (cultivator) | 25 min | — |
| Own harvester | 3–4 h | farm value ≈ 120k |
| Livestock stage | 6–8 h | 250k |
| Production chains | 12–18 h | 700k |
| Agri-empire (all fields) | 80–150 h | 10M+ |
A balance-bot test (§29) verifies these within ±40%.

---

## 10. Contracts & orders

### 10.1 Order board (quick, Hay-Day-like)
- A board at the farm gate with **6 order cards** from fictional townsfolk (portrait drawn procedurally: face shape, hair, colour).
  - Cast: *Mabel (baker)*, *Tomasz (mill owner)*, *Priti (café)*, *Ollie (school kitchen)*, *Rosa (market stall)*, *Grandpa Ike (retired farmer)*, *Dr. Vale (vet)*, *Juno (festival organiser)*.
- Each order: 1–3 goods with amounts, reward coins (= value × 1.25–1.6), XP, and reputation with that NPC. **No deadline** for normal orders.
- Fulfil from storage with one tap → delivery van animation → reward pop.
- Discard an order → new one appears after 1 game hour (prevents dead cards).
- Order sizes scale with Farm Level.

### 10.2 Field contracts (FS-like, long session)
- From the **Contracts** tab: "Harvest Field 18 for Riverside Mill — reward 6,800, they provide the field; keep 0 crop", "Sow 3 ha of canola for Grandpa Ike", "Deliver 30,000 L wheat by day 52 at 1.5× price".
- Field-work contracts on NPC fields use your machines (or leased ones). Deadline in game days (generous, ≥ 3 days), failing just cancels with no penalty except −small reputation.

### 10.3 Weekend/co-op contracts ("Big Jobs")
- Appear Fri–Sun **real-world** local time of the host (fun tie to real life) or anytime 2+ farmers are online.
- Large (e.g. "Harvest 5 fields for the Harvest Fair in 1 game day"), reward ×2, special XP, a unique decoration, and an **album photo** of everyone who participated (§17.7).
- Scaled to the number of online farmers, doable solo but much easier together.

---

## 11. Animals

Unlocked at Stage 3 (Farm Level 6+). Animals live in **pens/pastures** next to the farmyard. Simple, cute, satisfying; no death, no illness.

| Animal | Unlock | Pen cost | Capacity (upgrades) | Eats (per animal per day) | Water | Bedding | Produces (per animal per day) | Price each |
|---|---|---|---|---|---|---|---|---|
| Chickens | 6 | Coop 9,000 | 20 → 50 → 100 | 2 L wheat/barley/oats/corn mix | auto | — | 1 egg (pcs) | 60 |
| Sheep | 7 | Pasture 14,000 | 10 → 25 → 50 | 15 L grass or 8 L hay | trough | — | 2 L wool (as kg) every day | 400 |
| Cows (dairy) | 8 | Barn 38,000 | 10 → 25 → 50 | 40 L silage or 30 L hay + 5 L grain | trough | 5 L straw (optional +10% milk) | 25 L milk; 10 L manure | 1,200 |
| Pigs | 10 | Sty 30,000 | 10 → 30 → 60 | 10 L corn + 5 L wheat/barley (+soy +10%) | auto | straw optional | 1 pig-ready per 6 days (sell 450) | 300 |

- **Feeding:** unload feed into the pen's trough (drive there and tip trailer — satisfying pour) or tap **"Feed from storage"** (one tap, wheelbarrow animation). Trough shows "food lasts 3.5 days".
- **Collecting:** eggs/wool/milk appear as visible items (egg basket filling, wool pile, milk tank gauge). Tap **Collect** → items fly into storage with plinks. Workers can automate collecting (§14).
- **Happiness** (0–100, purely positive): fed + water + bedding + space → productivity 70–110%. Happy animals do happy idle animations (hop, tail wag). Low happiness never kills, just reduces output; shown with a gentle face icon.
- **Naming:** every animal can be named by a farmer (tap animal → ✎). Named animals show a tiny name tag and the namer in the Farm Book ("Bessie — named by Yumpri"). (§17)
- **Petting:** tap an animal → heart pop + sound, +1 happiness for that pen (once per animal per day), +1 XP. Pure joy.
- **Manure:** collected from cow barn/sty, spread with fertiliser spreader as organic fertiliser (same +30% as fertiliser but free). Optional loop.

> **Trailer loading (fix, v0.12.1):** `loadTrailer` now starts a fill (`trailer.loading`) and `tickLoading` moves 1 200 L/s from the silo into the trailer each tick while the tractor stands still at the silo; driving off, a full trailer or an empty silo ends it (`loaded` event with the litres moved). The 3D trailer shows a grain heap (height = fill, colour = crop) and a grain stream from the silo top while loading; `deliver` waits until loading is done.

> **Built in M9 (notes):** `src/data/animals.ts` + `src/sim/animals.ts`, save format v9 (`state.animals` is absent until the first pen). One pen per kind on the pastures P1–P4 (chicken/sheep/cow/pig), tiers 1–3 of capacity as in the table, `buyPen` / `upgradePen` / `buyAnimals` / `feedPen` / `collectPens` / `sellProduct` / `petAnimal` / `nameAnimal` commands. **Simplified for now:** animals eat silo grain (wheat, barley, oats, corn; 0.5 / 2 / 8 / 4 L a day for chicken / sheep / cow / pig — hay and silage wait for grass baling); feeding fills a trough for up to 4 days (`feedPen`); each 06:00 (also for every morning crossed in offline catch-up) a pen eats, makes `count × perDay × fed × (0.7 + 0.4 × happiness)` into its basket (max 3 days), happiness +4 when fully fed, −6 when nothing to eat, +1 per petted animal; nothing dies. Eggs / wool / milk / pork are collected into a product stock and sold from the Animals sheet at fixed prices ×0.95 (4 / 12 / 1.8 / 180 coins), not on the market chart. Individual animals (first 12 per pen) can be petted once a day (+1 happiness, +1 reputation) and named (name + namer kept). Milestones: first animals, first name, ten rounds, all four pens, fifty animals; daily task “look after the animals” when the farm keeps any. 3D: `render/animals3d.ts` (cartoon animals wander the pen, a shed each; tapping a built pen opens the sheet). **Not built:** grass mowing, baling, silage, telehandler, bales, manure, animal-product orders, bedding, trough/water drive-up feeding, animal routines for workers.

---

## 12. Production buildings

Production converts goods into higher-value goods. Runs continuously (including offline catch-up), simple recipes, visible conveyor animations.

| Building | Unlock | Cost | Upkeep/day | Recipe(s) (per cycle) | Cycle (game min) | Output value multiplier |
|---|---|---|---|---|---|---|
| Grain Mill | 9 | 48,000 | 60 | 1,000 L wheat → 750 L flour | 60 | ~1.5× |
| Bakery | 10 | 72,000 | 90 | 400 L flour + 20 eggs → 40 bread; 200 L flour + 20 eggs + 50 L milk + 50 L sugar → 20 cakes | 90 / 120 | ~2.2× |
| Dairy | 11 | 85,000 | 100 | 500 L milk → 40 L butter; 600 L milk → 60 L cheese | 90 | ~2× |
| Oil Mill | 12 | 66,000 | 80 | 1,000 L canola or sunflower → 400 L oil | 60 | ~1.8× |
| Sugar Mill | 14 | 95,000 | 110 | 2,000 L sugar beet → 300 L sugar | 90 | ~1.9× |
| Spinnery | 13 | 58,000 | 70 | 100 L wool → 50 fabric | 120 | ~2× |
| Jam Kitchen | 16 | 64,000 | 70 | 200 L strawberries + 50 L sugar → 80 jars jam | 90 | ~2.4× |

- Each building has **3 recipe slots** queued; toggle recipes on/off; inputs pulled automatically from storage; outputs stored as pallets in the barn (or "Auto-sell" toggle → Valley Freight sells at 0.95 price).
- **Upgrade** each building (×2 speed) for 60% of base cost (lvl +4).
- Visuals: chimney smoke when running, conveyor rollers, items sliding out, a small worker figure; idle shows a gentle "zzz" sign "Needs flour".

---


> **Built in M10 (notes):** `src/data/production.ts` + `src/sim/production.ts`, save format v10 (`state.production` is absent until the first plant). Six plants on spots south of the field lane (mill 48 000, bakery 72 000, dairy 85 000, oil mill 66 000, sugar mill 95 000, spinnery 58 000; upkeep 60–110 a day, charged each morning and in catch-up). Each plant has recipes (inputs from the silo, animal stock or made-goods stock → outputs) and runs one batch at a time, rotating its switched-on recipes, `waiting` showing what is missing; a 2× upgrade costs 60% of the price; auto-sell books each batch at price ×0.95, otherwise goods go to a store and are sold from the Plants sheet. Commands `buildPlant` / `upgradePlant` / `setRecipe` / `setAuto` / `sellMade`. Offline catch-up runs the plants. Milestones: first plant, first batch, 3 plants, all 6, 50 batches. 3D: `render/plants3d.ts` (pad, hall, silo, chimney smoke while working; tap to open). **Not built:** jam kitchen (needs strawberries), pallets and truck pick-ups, orders for made goods, market-chart prices for them, plant routines for workers.
## 13. Buildings, farmyard & decoration

### 13.1 Farmyard (starting layout)
- **Farmhouse** (evolves: Shack → Cottage (lvl 5) → Farmhouse (lvl 10) → Big House (lvl 15) → Manor (lvl 20); each upgrade is a free automatic celebration with a scaffold-and-reveal animation).
- **Machine shed** (parking spots: 6; upgrade +6).
- **Silo** (§8.1), **Barn**, **Washing bay**, **Order board**, **Mailbox** (journal/gifts, §17), **Notice board** (job board, §17.5), **Bench** (where the farm dog sleeps), **Flag pole** (farm flag designed at creation: colour + emblem).

### 13.2 Placement
- Grid-snapped (4 m) placement inside the farmyard zone and on owned fields (turn a field into a building plot). Ghost preview green/red, rotate 90°, confirm ✓ / cancel ✕ toolbar (same pattern as Realm of Clans touch toolbar).
- Move/sell buildings anytime (sell 60%).

### 13.3 Decorations (pure fun, long-term goal)
- 40+ items: flower beds, picket fences, lamp posts, hay-bale stacks, benches, scarecrows (5 styles), mailbox styles, fountain, windmill, gazebo, string lights, pumpkins (autumn), snowman (winter), sign posts with custom text (20 chars).
- Cost 200–20,000. Some unlocked only via Farm Book milestones or Big Jobs (bragging rights).
- Each placed decoration remembers **who placed it** (hover/tap shows "Placed by EliteRush").

### 13.4 Building upkeep table
Silo +5/10k L capacity; barn 10; coop 10; pasture 15; cow barn 40; sty 30; mill etc. see §12; house 0.

---

## 14. Hired workers & automation

Workers remove tedium as the farm grows (P3).
- **Amendment v0.6 (§1a.3):** hired drivers are the paid form of auto-drive (v0.7 §1b: available from day one — money is the only gate); Bill stays as early paid harvest help. Hired jobs are slower than driving yourself and never earn hand-driven or Perfect bonuses.
- Hire from the **Workers** tab: names generated from a list of friendly fictional names; each has a portrait.
- **Cost:** 30 coins per game hour while working (only while working).
- **Max workers:** 1 at lvl 2, 2 at lvl 5, 4 at lvl 9, 6 at lvl 14.
- Tasks: any field op (same auto-drive as players), harvest + unload to silo, **Animal care** (feed from storage + collect, once per game day), **Delivery runs** (sell a fill type when price ≥ threshold).
- **Routines (lvl 12):** "When Field X is READY → harvest → silo", "When grass is READY → mow → bale", "Every morning → animal care". Simple rule cards (IF ready THEN op), max 8.
- Workers show a small hat icon instead of a farmer colour on tracks; journal says "Worker Sam (hired by Strenger7) harvested Field 4".

> **Built in M11 (notes):** `src/data/workers.ts` + `src/sim/workers.ts`, save format v11 (`state.crew` is absent until the first hire). Up to 6 hands at a flat 90 coins a day (charged with the 06:00 upkeep, half in offline catch-up), each with up to 3 routine cards, 8 on the farm; money is the only gate. Cards: *field* (STUBBLE → plough, else cultivate; PLOUGHED/CULTIVATED → sow the chosen seeder crop; READY → harvest, falling back to the contractor when there is no harvester) which start ordinary hired-driver auto-drive jobs every 2 s of game time when the hand is free; *animal rounds* (feed pens, then the animals' own morning, then collect); *sell grain* (when today's price ≥ 90/100/110/120% of base, keeping 0/2 000/5 000/10 000 L); *sell goods* (animal products and made goods). Offline catch-up lets hands keep starting jobs while jobs run, and again after the calendar days. Commands `hireWorker` / `fireWorker` / `addRoutine` / `removeRoutine`. Journal line per task. **Not built:** worker figures in 3D, per-hour wages, grass/bale/fertiliser routines, delivery runs, rule conditions beyond the four cards.

---

## 15. Progression

> **Amendment v0.7 (§1b, M5.9):** levels no longer unlock anything. Farm XP/Level survives only as **Reputation** (a light score that scales daily rewards, at most +30%); the stage table in 15.2 describes *typical* farms, not gates — every machine, field and crop is open from day one and money is the only gate. Level-ups are replaced by **farm milestones** (§1b.5), kept as history.

### 15.1 Farm XP & Farm Level (shared by the farm)
XP sources (all small, frequent):
| Action | XP |
|---|---|
| Field op completed | 1 per 100 m² (min 5) |
| Perfect coverage op | +20% |
| Harvest sold (any way) | 1 per 100 coins earned |
| Order fulfilled | order XP (15–200) |
| Contract completed | 50–500 |
| Animal product collected | 1 per collection |
| Production cycle completed | 3 |
| Petting/washing/first-of-day actions | 1 |
| Farm Book entry unlocked | 25–250 |

Level curve: `xpToNext(L) = round(120 × L^1.6)` → L1→2: 120, L5: 1,580, L10: 4,780, L20: 14,490, L30: 27,900. Levels 1–50 defined, beyond 50 "Prestige stars" (+1 star per 30,000 XP, purely cosmetic).

**Each farmer also has personal stats** (XP contributed, hours, fields sown…) used for fun titles (§17.6) — never ranking pressure.

### 15.2 Career stages
| Stage | Levels | Theme & unlocks |
|---|---|---|
| 1. The Old Plot | 1–4 | Wheat/barley/oats/grass, Old Rusty, contractor harvest, cultivator, fertiliser, first fields, order board, first harvester at 3, baler at 4 |
| 2. Growing Farm | 5–7 | Bigger machines, canola, corn, planter, workers ×2, silo upgrades, cottage, chickens at 6, sheep at 7, silage |
| 3. Livestock | 8–10 | Cows, pigs, mid harvester, Grain Mill (9), Bakery (10), farmhouse |
| 4. Production | 11–14 | Dairy, Oil Mill, Spinnery, Sugar Mill, potatoes, beets, routines, big machines |
| 5. Agri-Empire | 15+ | Titan tractor, Colossus harvester, Jam Kitchen, strawberries, own Farm Shop (sell anything at +10% from your yard, lvl 18), Manor, Valley Legend goals |

Level-up flow: chime + confetti + card "Level 6! New: Chickens 🐔, Corn 🌽, Planter" with **"Show me"** buttons that pan the camera to the relevant place / open the shop.

### 15.3 Reputation
- Per NPC (order board cast) 0–5 hearts. Increases with orders/contracts. Each heart: better order rewards (+5% each) and a small personal gift once (decoration).

### 15.4 Farm Book (collection, long-term)
Pages: **Crops** (each crop: first harvest, 10k L, 100k L, 1M L), **Animals** (first, 10, 50, named one), **Machines** (own each one: silhouettes until owned), **Products** (first of each), **Land** (own % of valley: 25/50/75/100), **Friends** (all farmers active on same day; relay farming chain of 3+ farmers on one field; 100 thanks given…), **Seasons** (play each season, first snow, harvest under the stars…).
Each entry: stamp animation, XP, some unlock decorations. Entries record **who unlocked them** and the date.

### 15.5 Valley Legend goals (endgame)
Own all 26 fields, all buildings max, 50 named animals, 10M lifetime earnings, every Farm Book page. Completing grants the "Valley Legend" golden sign at the gate engraved with **all farmers' gamertags**. Play continues forever.

---

## 16. Session design & Quick Jobs

> **Amendment v0.6:** daily hooks (daily tasks + chest, gentle streak, "Coming up" panel, weekly market events, reward every 1–2 min) are defined in §1a.5 and are built in M5/M7. Quick Jobs suggest driving yourself first.

### 16.1 Open → farm in one tap
- Cold start shows a 0.8 s logo splash only on first visit of the day, then the **farm directly** (last farm auto-loads). Menu is behind ☰.
- If there is presence news: the **"While you were away"** replay (§17.1) starts automatically with a big **Skip** button.

### 16.2 Quick Jobs card
After the replay, a collapsible card at the bottom shows **up to 3 suggestions**, each with time estimate and reward preview:
- Priority rules: (1) READY fields → "Harvest Field 4 · ~2 min · ≈ +3,200 🪙"; (2) full animal products → "Collect eggs (20) · 10 s"; (3) high price for something in storage → "Sell wheat — price is 📈 +18% today"; (4) STUBBLE/CULTIVATED fields → "Sow Field 2 with barley · ~1m 30s"; (5) fulfillable order → "Mabel's order is ready to deliver · +420 🪙"; (6) a job-board note from a friend (§17.5).
- Tap a suggestion → camera flies there, confirmation card already filled → **Go**.

### 16.3 Session-closing feel
- A small **"Today on the farm"** summary appears when the app goes to background after ≥ 60 s of play is skipped (can't show on close) — instead, the **next** visit's replay includes your own last session briefly ("You: harvested Field 4 +3,180").
- Saves happen every 10 s and on `visibilitychange`/`pagehide` — closing is always safe.

### 16.4 Long session hooks
Planning seasons, price charts, production chains, decorating, Big Jobs, expanding, Farm Book, manual driving, contract chains, routines.

---

## 17. Presence — feeling friends without pinging them

### 17.1 "While you were away" replay
- **Recording:** the sim appends compact **presence events** to `state.presence.log` (ring buffer, max 4,000 events, ~ 120 KB):
  - `jobStart/jobEnd {farmer, field, op, vehicleModel}`
  - `pathSample {vehicleId, farmer, x, y}` every 2 s for vehicles driven by a farmer or worker (quantised to 0.5 m, int16)
  - `sale {farmer, good, amount, coins}`, `purchase {farmer, item}`, `build`, `levelUp`, `orderDone`, `animalNamed`, `gift`, `thanks`, `note`, `bookEntry`, `photo`.
  - Each event stamped with `tick`, `day`, and `wall` (host wall-clock ms, for "3 hours ago").
- Each farmer has `lastSeenTick` in the save.
- **On open**, if events exist from *other* farmers (or catch-up) since `lastSeenTick`:
  1. Camera flies a gentle overview of the farm.
  2. **Ghost playback (20–30 s total):** path samples are played back sped up, scaled to fit 20 s, grouped by farmer: semi-transparent vehicles in the farmer's colour drive their routes, fields re-paint in a time-lapse, little coin bursts at sales, floating name tags "Yumpri 🌾". Max 4 farmers shown; extra summarised.
  3. Title card: **"While you were away…"** with lines (fade in one by one):
     - "🌾 **Yumpri** harvested Field 7 · +18,400 🪙 · 6 h ago"
     - "🚜 **Vortex** bought a Bramble 90 · 3 h ago"
     - "🐄 **Strenger7** fed the cows and named a calf *Maple*"
     - "🌙 While the farm slept: Field 3 finished growing"
  4. Footer: "The farm earned **+31,250 🪙** while you were away" with rolling counter.
  5. Buttons: **Skip** (always visible from second 0), **Replay**, **Continue**.
- Afterwards `lastSeenTick = now`. The full history is in the **Journal** (§17.4).

### 17.2 Traces in the world
- **Tyre tracks & furrows:** coverage cell rendering is tinted subtly (8% blend) with the colour of the farmer who worked it; tyre-track decals in that colour fade over 2 game days.
- **Field signs:** small wooden sign at each owned field's gate: crop icon + "Sown by **Yumpri**, Day 41" + growth bar. Harvest-ready fields get a sparkle.
- **Parked machines stay where left**: if parked < 2 game hours ago they show "still warm" steam and the cab door ajar; the last driver's **cap** (colour of farmer) on the seat.
- **Personal items:** each farmer picks a **keepsake** at registration (mug, cap, guitar, football, cricket bat, kite, headphones, teddy, book, camera). It appears on the farmhouse porch. When a farmer played in the last 24 real hours their keepsake has a soft glow; long absence → it's still there, waiting (never sad).
- **Nameplates** on machines/decorations/animals (§6.1, §13.3, §11).

### 17.3 Silent help: gifts & thanks
- **Gift crate:** from storage, select goods or coins (if separate wallets) → "Leave a gift for…" → choose farmer(s) → a wrapped crate appears at the farm gate with a tag. When that farmer next opens the game, the crate wiggles; tap → unwrap animation → goods to storage, journal line. Also a free "flower" gift (no cost, 1/day) for pure sentiment.
- **"🙏 Thanks":** every journal line and every field sign has a thanks button. No notification is sent; the recipient sees "**Hsay** thanked you for harvesting Field 7 🙏" in their next replay. Counts in Farm Book ("Thanked 100 times").
- **Fixed for you:** if a farmer finishes a job another farmer started, the journal says "Strenger7 finished the ploughing Vortex started 🤝" (relay farming).

### 17.4 Journal (the mailbox)
- Tap the **Mailbox** at the gate or the 📖 HUD button.
- Chronological feed grouped by day, filter by farmer, each line with time ago, icon, thanks button.
- Pinned at top: unopened gifts, notes for you.

### 17.5 Job board & notes (async coordination without chat)
- **Notice board** at the farmyard: farmers pin **notes** (max 80 chars, preset suggestions: "Field 3 needs fertiliser", "Please sell wheat if price > 1,600", "Saving for the harvester!", "Don't sell the canola, it's for the oil mill") optionally attached to a field/good.
- Notes can be **claimed** ("I'll do it") and **done** (✓, author gets a thanks automatically).
- **Saving goals:** a farmer can create a shared goal "Bramble 90 tractor: 24,000" — a progress jar at the board fills as money grows; when reached, any farmer can buy it with a celebration naming everyone who contributed earnings.

### 17.6 Fun titles (never leaderboards)
Weekly (every 7 real days) the journal awards playful titles based on personal stats: *Harvest King/Queen* (most harvested), *Night Owl* (most play between 00:00–05:00 local), *Early Bird*, *Cow Whisperer* (animal care), *Big Spender*, *Market Wizard* (best average sell price vs base), *Tidy Farmer* (perfect coverage %), *Helping Hand* (most jobs finished for others), *Gift Giver*. Titles show next to the name for that week. Max 1 title per farmer; everyone who played gets at least a "Thanks for farming 🌻" badge.

### 17.7 Farm album (shared memory book)
- Automatic **photos** at milestones: first harvest, each level-up of 5, new animal type, building completed, Big Job done, everyone-online moment (≥ 3 farmers simultaneously), first snow, year anniversaries.
- Photo = a 480×360 JPEG (quality 0.7, ~25 KB) rendered from the current view with a polaroid frame, caption auto-generated ("Day 64 · Our first cows · Hsay, Yumpri, Vortex"), stored in IndexedDB (max 80 photos, oldest non-starred dropped). Farmers can **star** photos (kept forever) and add a 60-char caption.
- Manual **camera button** in the HUD: take a photo anytime (max 5 per day per farmer).
- Album screen: scrapbook layout, swipe pages; "Share" exports PNG via Web Share API (phone) or download (PC).

### 17.8 Live presence (when friends ARE online)
- Online farmers have a small avatar bubble on their current vehicle/location, colour ring. Farmhouse lights + chimney smoke when anyone online.
- **Emotes** (no typing needed): 👋 🎉 👍 ❤️ 😂 🚜 — pop above your vehicle for 3 s.
- Optional **quick chat** (preset phrases + free text 80 chars), off by default on phones.
- "Follow camera" on a friend: tap their avatar in the online list.

---

## 18. Multiplayer (real-time co-op)

> **Amendment v0.6:** live play centres on weekly **team jobs** (§1a.7): 50% of members online (min 2), roles, +10% reward per extra friend, exclusive rewards, open several days, prep counts, "plan a farm night" vote. Big Jobs below become team jobs.

### 18.1 Model
- **Host-sequenced deterministic lockstep** (same family as Realm of Clans):
  - All peers run the same sim.
  - Every peer sends its commands to the host. The host stamps each with `execTick = currentTick + INPUT_DELAY (3 ticks = 300 ms)` and broadcasts a **tick bundle** each tick: `{tick, cmds[]}`.
  - Peers advance tick T only when they have the bundle for T. If missing for > 1 s, show "Waiting for host…" (rare).
  - Smoothness: render interpolation hides the 300 ms delay; local UI shows immediate feedback (button press, path preview) before the command executes.
- **Join:** host clicks **"Open farm to friends"** → 5-letter code (e.g. `RK4QZ`). Friends enter the code on the menu → connect via Trystero (Nostr signalling, WebRTC data channel; STUN only: `stun:stun.l.google.com:19302`, `stun:global.stun.twilio.com:3478`).
- **State transfer:** on join the host pauses 1 tick, serialises state (gzip via `CompressionStream` when available, else raw JSON), sends in 16 KB chunks, guest loads and starts at the next tick. Target < 2 s for a 1 MB save.
- **Desync:** hash every 50 ticks (§3.5). On mismatch: guest requests a full state resend (silent, < 2 s, small "Syncing…" pill).
- **Host leaves:** game pauses for guests with "Host left — the farm was saved on their device and yours" (§19.3), guests return to menu with their mirror save; any guest can host from their mirror.
- Max **6 farmers online** together. Unlimited registered farmers per farm (practical cap 16).
- Each online farmer controls their own vehicles/jobs; any farmer can use any farm machine not currently in use by another (lock icon "Vortex is using this").
- Host-only settings: time speed, pause, kick, farm settings.

### 18.2a Accounts & careers (amendment, v0.1)
Replaces the anonymous device profile below as the identity:
- **Login** on start: **username** (3–16 letters/numbers/_, case-insensitive, unique per player) + **4-digit PIN**. Low security by design: it only separates careers and identifies farmers. Accounts live on the device (localStorage, PIN stored as a salted SHA-256 hash). A new username creates the account. Staying logged in is the default; if a career was open last time the game opens straight into it, otherwise the **Careers** menu.
- **Careers** (= farms): a player can have any number. The creator is the **owner** 👑. The owner adds/removes other farmers **by exact username** (in game: ☰ → Farmers). Only the owner and those usernames can see, open and (from M8) join that career. Careers menu: My careers (owned + member of), New career, Join a friend (code, M8), Log out. **Invite link (2026-12-15, game v0.49.3):** the Farmers sheet's Share sends `…/?join=CODE`; opening it goes to Join a friend with the code filled in (after login if needed, and skipping the jump back into the last farm). The code is read once and removed from the address bar. The code itself is the invitation (up to 16 farmers). **Join by code from the cloud (v0.49.4):** with nobody online, Join a friend resolves `codes/<CODE>`, then the joiner adds themselves to `farms/<id>.members` with a `:commit` (`appendMissingElements` + `joinCode`); the rules allow a non-member exactly that write when `joinCode` equals the farm's current `code` (empty when the farm is taken offline). Uploads never overwrite `members` (union only; non-owners may only add); the owner's Remove sends `removeAllFromArray`. Downloads merge the online list into the save's farmers, and the phone that runs the farm reads the list (masked GET) at open and every minute and adds anyone new with `codeJoin`; removals that could not reach the cloud are kept (`ra.drops`), retried, and never re-added. Rules checked in the Firestore emulator against the real client. `codes` allow get, not list. A live host still adds code-joiners with `codeJoin`. A removed farmer who still has the code can join again until the farm is taken offline. **Stuck guests (v0.49.5):** the host answers `alive`/`need`/`resync`/`cmd` from a phone it no longer counts as a guest with `drop` (it says hello again); a guest still missing its tick after `REJOIN_MS` 12 s re-sends hello, and after `STUCK_MS` 30 s treats the host as lost. **Wedged machines (v0.49.6):** `moveDriven` skips machine/scenery contact when the rig already overlaps something where it stands (`machineHit` at its own pose), so it can always drive out. **Update prompt (v0.49.7):** `vite.config.ts` emits `version.json` (`{version}` from `src/config.ts`); `src/ui/update.ts` fetches it (no-store, never cached by `sw.js`) 5 s after boot, every 5 min and on becoming visible, and if `newerBuild` shows a card: Update now (runs the open game's `stopSaving`, max 5 s, then `freshStart(false)`) or Later (30 min). Off in dev and `?test`. **Porch uncle Easter egg (v0.49.8):** `src/walk/uncle.ts` — a `Farmer3D` with look `uncle` (white shirt, grey trousers, black sandals, short grey hair, gold watch) sitting on the porch plank at (567.6, 664.25) facing the yard (`perch()` pose); within 5.5 m of the player (on foot or the driven machine) he turns to them and talks (mouth, nodding, a waving hand) with a speech bubble drawn by `world.drawBubble`, cycling four Gujarati lines (4.2 s each, 2.2 s apart; a line once started is finished). Render-only, solid to the walker. **Porch lamp (v0.49.9):** `PorchLamp` in the same file — bracket + bulb over the door at (569, 662.95, 2.55 m), one `PointLight` (warm, range 11 m, kept in the scene with intensity 0 by day so shaders don't recompile) plus an additive glow pool on the porch and yard; fades on from `night` 0.25 to 0.6. **Shouting (v0.49.10):** lines 0–1 (`SHOUT_LINES`) make him stand (`perch(…, stand, shout)`: root lifted 0.33 m, legs straight, body turned to the player ±1.3 rad), point and shake a fist, with a red shaking bubble (`bubble.shout`); he stays standing while the player is near and sits once they are past 8 m and the line is done. Line 2 now reads “હા તો મારની પણ”. v0.49.11: arriving at the uncle (the frame he starts on you) eases the camera to max zoom (ZOOM_MAX) from wherever it was; not in the chase view; the player can zoom out again straight away. v0.50.0 — farm chat: `chat`/`chatlog` wire messages (net/session.ts), not part of the farm state; the host stamps the sender's name and passes each line to everyone; a newcomer gets the last 40 lines (CHAT_LOG); lines are one line, ≤ 200 characters (CHAT_MAX); each phone keeps the farm's last 100 lines in localStorage `ra.chat.<farmId>` (ui/chat.ts). 💬 button with unread badge, shown while the farm is online; toast for new lines while the chat is closed. Live only: offline friends see notes, not chat. v0.51.0 — walkie-talkie (push to talk): net/voice.ts sets up one WebRTC audio link per pair of phones, signalled over the farm's own transport (`vc` messages: hi / sdp / ice / talk; the name that sorts first makes the offer), so it runs the same over Trystero and BroadcastChannel. The sender's track is swapped in on press and out on release (no renegotiation; nothing is sent while nobody holds the button). Each press lasts at most 45 s (TALK_MAX_S); the mic is let go after 90 s idle (MIC_IDLE_MS) or when the app is hidden. ui/walkie.ts: 📻 hold button (V key), chirps, “📻 name” pill, 📻 emote over the speaker, mute switch in the chat sheet (`ra.walkie.mute`). STUN only, like the farm. The e2e co-op run checks real audio arriving in the friend's tab (fake mic) and none after letting go. v0.51.1: an iPhone said “No microphone found” (any error but NotAllowedError got that text). Now openMic asks with the voice settings, then `{audio: true}`, then `{audio: true}` with the game's AudioContext suspended for the moment (VoiceHooks.quiet); never again after NotAllowed/SecurityError. `micTrouble()` names the real cause (blocked → how to allow it; NotFound; NotReadable = busy; otherwise the browser's own name and message). v0.51.2: the real iPhone error was InvalidStateError “AudioSession category is not compatible with audio capture”: audio/core.ts sets `navigator.audioSession.type = 'playback'`. voice.ts sets it to `play-and-record` before asking for the mic and back to `playback` when the mic is let go (or couldn't start). v0.51.3 — walkie-talkie quality: `radioSdp()` rewrites the Opus line of the description each side sends (the other side's encoder follows it): maxaveragebitrate 12000 (VOICE_BPS), maxplaybackrate/sprop-maxcapturerate 8000 (narrowband), mono, usedtx=1, useinbandfec=1, ptime/maxptime 60 (VOICE_PTIME). The sender is also capped with setParameters maxBitrate 16 kbps. The mic goes through a radio chain before it's sent (VoiceHooks.shape, ui/walkie.ts: high-pass 380 Hz ×2, +7 dB at 1.7 kHz, tanh crunch, low-pass ~3 kHz ×2, hard compressor). Listeners get soft band-passed static under a friend's voice and a squelch burst after the end chirp. e2e: received ≈1.3 KB and ≈38 packets in 2.5 s (was 6.6 KB at 20 ms packets); the test fails above 3.5 KB / 70 packets or if the filter isn't on the mic. v0.52.0 — 🚜 Fleet tab (ui/fleet.ts, pure helpers in ui/fleetinfo.ts): the farm's own machines (npc excluded) by kind, numbered when two share a model, with whereIs() (driving / hitched / stuck / hired driver / parked, plus field, POI or road) and the distance from herePos() (your cab, or your farmer on foot). 📍 = showVehicle; 🧭 Guide sets navTarget in main.ts. Each frame, world.nav gets the target and the farmer's spot. render/world.ts drawNav draws: a bobbing orange marker and label over the machine; an arrow 52 px from the farmer in the machine's screen direction, with the distance when the machine is off screen; or, with no farmer to start from, an arrow at the edge of the screen. It stops on arrival (5 m on foot, 9 m driving, in its cab, or pulling it) with a toast. v0.52.1: the arrow beside the farmer was drawn on the world overlay and jumped with every camera or farmer jiggle, so it moved to the HUD: ui/navhud.ts is a compass card whose needle eases (k = 1 − e^(−7·dt), the short way round: turnToward) toward world.screenAngle(from → machine). The words update at most 4×/s, and ✕ stops guiding. The world draws only the bobbing marker over the machine. Placement: under the avatars (portrait), right of the tab column (landscape), name hidden while driving in portrait, bottom centre while driving in landscape. **v0.53.0 — arrange the driving controls:** ✥ in the cab's top bar (beside Exit) or ⚙️ Settings → 🎮 Driving controls opens an arrange mode (outside a cab it shows a stand-in cab). While arranging, touches move controls instead of pressing them: drag to move, tap then pinch or slider to resize (50–180 %). Parts: wheel, gas, brake, gearbox, cruise, straight line, tool-button group, speedometer. Applied with CSS translate/scale, which keeps touch input working since the wheel and pedals read getBoundingClientRect. Stored in localStorage `ra.driveLayout` per orientation (portrait/landscape), re-applied on opening the cab and on resize, and clamped so each part stays on screen. Reset (one) and Reset all; Esc/Enter finish on a keyboard. **v0.53.1:** the ✥ button carries a “Layout” label, and a one-time toast on the first cab entry (touch) points to it (`ra.layoutHint`). **v0.53.2:** removed the 3 m “hedgerow” grass frame painted round each field in the ground texture (it read as a dark border, especially in autumn and rain), and the grass carpet's mask round fields shrank from 3.5 m to 0.5 m so the meadow meets the field edge. Trees and props still keep 3.5 m clear of fields.
> **M14 step 3, part 1 — performance pass: graphics quality ladder (v0.54.0).** `src/render/quality.ts` (pure, unit-tested): six steps from lightest to finest; going down drops grass tufts (100 → 25 %) and sun-shadow map size (phone 2048 → 1024, computer 4096 → 2048) before resolution (100 → 60 % of the device pixel ratio, never under 0.75). `QualityLadder.frame(ms)` steps down after 1.2 s of frames ≥ 15 % over the target and up after frames on time for a wait that starts at 8 s and doubles (to 2 min) each time a step proves too slow. Only frames that follow a drawn frame count (the render-on-change loop's idle gaps are skipped, `World.frame(now)`); gaps over 1 s count as pauses. Replaces the old resolution-only adapter, which could never step back up at 60 Hz (it waited for frames under 15 ms). Modes in ⚙️ Settings (`settings.graphics`): auto; best (top step, never moves); battery (draws at most 30 fps, top step 4 of 6). Shadow size changes free the old map without a shader rebuild. The step is kept in `ra.gfxLevel` and the next launch starts one step above it. 📈 Show frame rate (`settings.showFps`, or `?fps`) shows fps, mode, step, pixel ratio, draw calls and triangles.
> **M14 step 3, part 2 — visual upgrades (v0.55.0).** `src/render/atmos.ts`: `atmosOf(look, night)` (pure, tested) turns the season look into cloud-shadow strength (sunny only: none at night, overcast > 0.8 or fog), cloud cover, wind (0.85 breezy → ~2 in rain) and puddles (rain only); shared uniforms `ATMOS_U` and GLSL `cloudShade(w)` (a soft tileable cloud texture, 640 m tile, drifting 4.5 m/s, up to −34 % light) and `puddleAt(w, bare)` / `wetLook` (two octaves of the noise texture; standing water mixes toward the fog/sky colour, wet surfaces darken). Applied to the ground (puddles on non-grass), roads (wet sheen, puddles), field soil, crop shells, the grass carpet and trees; crop lean, grass and tree sway scale with `uWind`. `patch()` gained `fragEnd` (after lighting, before tone mapping and fog). Water: rain rings, one drop per 1.6 m cell. Vehicles: an additive halo sprite per headlight at night (own material per lamp). Quality ladder: step 0 drops cloud shadows, steps 0–1 drop the halos. `World.lookOverride` forces parts of the look for tests and screenshots. Already there before: tree/crop/grass sway, blob shadows under machines, headlight pools.
> **M14 step 3, part 3 — premium look (v0.56.0).** `src/render/post.ts`: optional screen effects behind four switches (`settings.fxAo`, `fxBloom`, `fxGrade`, `fxTilt`; defaults on, on, on, off). The scene renders once into a half-float target with MSAA (2 samples on phones, 4 on computers) and a depth texture; glow and miniature blur work at quarter size (4-tap downsample, bright pass with a 1.25 threshold, separable 9-tap gaussian); one full-size pass adds soft shading from depth alone — six pairs of opposite neighbours, a crease where their inverse-depth average sits nearer than the pixel (flat ground stays clean), ignoring big depth jumps, per-pixel jittered — then the glow (stronger at night), the tilt-shift band, tone mapping, sRGB, the colour grade (saturation ×1.12, contrast ×1.06, cool shadows / warm light, vignette) and the day's tint (which replaces the grade quad while effects are on). `World.fxNow`: off in test mode and battery saver; on ⚖️ Auto glow, grade and miniature need one of the two finest quality steps and soft shading the finest; 💎 Best always. With every effect off the scene is drawn straight to the screen as before (no cost); the pipeline is made the first time an effect is on. **Cinematic colour choices (v0.57.0)**: the single grade toggle became a choice of seven looks (Natural, Golden, Crisp, Film, Vivid, Pastel, Black & white) or Off. A look is a small table of numbers in `src/render/grades.ts` — saturation, contrast, shadow and highlight tints, a lift for faded blacks and vignette strength — fed as uniforms to the existing final pass, so switching looks is free. Saved in settings as `fxLook` (default Natural); unknown values fall back to Natural. **Clouds below the camera (v0.58.0)**: at the widest zoom two thin transparent cloud layers (250 m and 330 m up) show the thick cores of the cloud-shadow tile, shifted along the sun so each puff sits over its shadow, plus a slow noise drift. They fade in only below zoom ≈ 0.55, and never when the camera is within ~25 m of a layer; off in the chase view, in test mode and at quality step 0. While they show, the world keeps drawing every frame so the drift is smooth.
> **M14 step 4 — accessibility settings (v0.59.0), §26.** Settings → ♿ Accessibility, all per device (`ra.settings`): **text size** `textScale` 0.9 / 1 / 1.15 / 1.3 — every CSS font size is `calc(Npx * var(--ts, 1))` and the field/place names on the map scale too, except fixed-size controls (driving wheel, pedals, gearbox, tool buttons, speedo, walk stick and buttons, tab bar, nav dial, walkie button, layout panel, fps meter); the top bar on an upright phone grows to at most 105 % so the clock stays on screen (a unit test fails if a new font size skips the variable). **Night darkness** `nightDark` 0–100 %: lighter nights raise the sky and sun light (+90 % / +50 %) and exposure (+45 %) and drop the blue night tint, while `night` itself is untouched so lamps, headlights, windows, halos and night music still come on. **Reduce motion** (moved here): its first default follows the phone's prefers-reduced-motion; besides no shake, fewer sparkles and no money roll, the camera now keeps up with what it follows at once. **Colour-blind friendly** `cbSafe`: farmer colours from a 12-colour Okabe–Ito / Paul Tol set alternating light and dark; same hash slot, so each farmer's colour maps one to one (initials and names already show). **Walking joystick on the right** `stickRight`: the stick and the Jump / Get in buttons swap sides, clear of the camera buttons. Still open from §26: invert pan, edge scroll, translations.

> **Vehicle mechanics — engine, gears and load (v0.60.0), §1a.2 / §23.** Hand driving runs a deterministic drivetrain (`sim/drivetrain.ts`, + − × ÷ only) in place of the old constant-power model. **Engine:** full-load torque from the machine's hp (`tRated = hp·745.7 / ω_rated`), a parabola peaking at ~0.68 × rated revs (torque rise 20 % on Old Rusty, 35–40 % on the others), flatter below the peak, falling linearly to 0 at 1.07 × rated (governor); Old Rusty idles at 650 and is rated at 1800 rpm, the others 800/2200 (2000 from 200 hp), combines 900. **Gearbox:** D road range (Old Rusty 0.72/0.86/1 × road speed, others 0.68/0.79/0.9/1), L field range (Old Rusty 5 gears 0.18–0.62, others 7 gears 0.16–0.64), R one gear, N neutral. Automatic: standing, it picks the highest of the first three field gears that still accelerates the rig briskly (D always pulls away in D1, slipping the clutch); moving, it changes up once the revs pass a point that rises with how hard you push, and only where the next gear — after the speed lost in the change — pulls harder than this one (or this one is on the governor); it changes down when the revs sag while the rig slows, or when the engine lugs. A change takes 0.22 s (powershift, 35 % of the torque through) or 0.3 s (Old Rusty's crash box, 25 %), then 0.4 s before the next. **Physics:** the pedal asks for a speed (pedal × top speed, as before — cruise control unchanged); the drive force is the engine torque through the gear (×0.8 driveline efficiency), capped by grip, against rolling resistance by surface and tool draft (plough 0.6 × its hp at work speed, cultivator 0.5, mower 0.12, spreader 0.1, others 0.3), with the engine's inertia felt through the gear. The clutch slips until the wheels reach 1.08 × idle. Off the gas in gear the engine brakes (more in low gears); N rolls freely and the pedal revs the engine. A running PTO tool takes 15–60 % of the tool's hp from the engine and holds the revs at rated. Combines: hydrostatic, the engine holds its revs, the pump trades speed for pull up to 1 m/s². **Lugging:** full torque and the rig hardly getting going (revs under the torque peak, or the clutch slipping on and on) builds `lug`; the strain mechanic (`sim/engine.ts`) now counts a heavy tool in D only while the engine actually lugs — so a tractor with ≥ 1.5 × the tool's hp pulls it in D, and one matched to it (≤ 1.2 ×) lugs and blows its engine as before. Every allowed tractor + plough/cultivator works in L at 15–25 km/h (Old Rusty + 4 m plough ≈ 18 km/h; Field 1 by hand ≈ 3 minutes). **Co-op:** the engine (revs, gear, range, load, lug, clutch, shift, acceleration) is the pose's fields 15–22; every copy takes it from the pose (an older app's pose has none and the old gear rule applies). It is not in the farm check. **UI & sound:** rev-counter arc in the speedometer coloured by load, red pulse when lugging, gear label ("D2", "L5", "R", "N"); engine sound from the real revs and load (`EngineInput.eng`), clunk per gear change (crash box / powershift / range thud), gear whine in L and R, hydrostat hum, over-run pops on Old Rusty; exhaust smoke size and greyness by load, black on a stamp of the pedal or a lug. Hired machines keep the virtual gearbox sound. A full trailer on a field is too much for the road range of most tractors (Old Rusty, Ironoak 140, Northfjord 220 can't get a full trailer going on stubble in D): the engine lugs (no strain — only a heavy tool in the ground blows it) and the driver gets a hint to shift to L, which pulls it away everywhere. Not done: a manual gear-shift option.

> **Koyota Haulux pickup (v0.61.0), §1a.2 / §1a.5 / §23.** A new machine kind `pickup` (model `ut_haulux`, brand Koyota, 21 000, upkeep 12/day, tier 3, 5.3 m, wheelbase 3.085 m). **Engine** (`sim/drivetrain.ts` `pickupSpec`, + − × ÷ only): a piecewise torque table — 230 Nm at 750 rpm, 370 at 1 200, 500 from 1 600 to 2 800, 421 at 3 400 (201 hp / 150 kW), 0 at 4 400; idle 750; turbo lag: the throttle the engine can use rises at most 1/0.45 s. **Gearbox:** 6-speed automatic 3.6 / 2.09 / 1.488 / 1.0 / 0.687 / 0.58, reverse 3.732, final drive 3.909, tyre radius 0.375 m; L = low range ×2.566 (4L). **Torque converter** (`tcStep`): stall 2 200 rpm, torque ratio 1.9 at stall falling to 1 at a speed ratio of 0.85 (coupling); lock-up in D from 2nd above 1 250 rpm turbine speed on a light-to-medium pedal (hysteresis). Shift map by pedal demand d: up at 1 450 + 2 450·d rpm, down at 900 + 1 100·d, skip-shifts allowed (kick-down), 0.35 s per change at 60 % torque. Engine braking off the gas 1.0 locked, 0.35 through the converter; neutral drag 0.08. **Physics:** car tyres (`physics.ts` `tyresOn`: road crr 0.015 / µ 0.85, grass 0.06 / 0.5, soil 0.09 / 0.45, loose 0.15 / 0.38) and air drag ½·1.2·0.42·2.75·v². **Driven weight** (`pickupDriven`): 2H = kerb 2 100 kg × 0.43 on the rear + 1.1 × the load (the tub sits behind the rear axle) + m·a·h/wb (h 0.75 m), clamped to 20–100 % of the mass; 4L = the whole mass. Traction control holds the drive force under grip; spinning wheels at < 3 m/s count as lugging and the driver gets a "shift to L (4L)" hint. **Top speed** (`manual.ts` `topSpeed`): 27.8 m/s governed on road; × 0.7 grass, × 0.55 soil, × 0.4 loose; 4L at most 11.1 m/s. Measured: 0–100 km/h ≈ 11 s empty, ≈ 14 s with a full tub; 80 km/h cruise D6 locked ≈ 1 300 rpm; 100→0 braking ≈ 3.3 s. **Tub** (`sim/vehicles.ts` `haulerOf`, `carriesLoad`, `binName`): `trailerOf` returns the pickup itself, so loading at the silo, tipping, delivering (Mill / Co-op / town) and the combine's pipe (aimed at the tub, `PICKUP_BED` 1.8 m behind the centre) all treat it as its own trailer; capacity 1 000 L (750 kg). Orders start at 2 000 L, so a tub load sells at the self-delivery price. **Suspension** (render only, `render/vehicles3d.ts` `rideSprung`, pickup only — the tractors stay rigid on tyre air): each hub follows the relief under it (12 cm bump, 10 cm droop); the body rides on heave / pitch / roll springs (~1.35 Hz) with damping that softens as load rises; squat / dive from acceleration (0.004 rad per m/s², ±0.04), roll from speed × yaw rate (±0.09), and a load sinks the rear on leaf springs and lifts the front a hair. **Co-op:** the pose carries the engine as before (8 numbers); the governed 27.8 m/s stays under `drivePose`'s 30 m/s check. **UI & sound:** 120 km/h speedometer, D = 2H / L = 4L toasts, 🛻 Haulage shop tab, fleet group, Farm Book entry, card spec, 'In the tub' fill bar; engine voice: four-cylinder, idle 750, rated 3 400, turbo whistle, soft thump on shifts, no air-brake hiss. Crew sit a size smaller (seat scale 0.72) to fit its real-height cab (1.82 m roof). Not done: 4H; the pickup towing a trailer; scenery hits only bounce it (only machine-to-machine crashes wreck it). **v0.61.1:** shorter bonnet (≈1.2 m grille to windscreen, was ≈1.6 m, about the tub's length): windscreen and A-pillars 0.3 m forward, nose 0.14 m shorter; wheelbase, tub and physics unchanged.

> **Raindrops on the screen (v0.62.0), M14 visual pass.** `src/render/raindrops.ts` + the premium-look final pass (`post.ts`). The screen is a pane of glass: a procedural shader draws four layers in screen space (units of the shorter screen side, so drops are the same size upright and sideways): two layers of small beads (cells 0.034 and 0.05; each may hold a bead that gathers, sits 8–20 s and dries) and two of sliding drops (tall cells 0.12 × 0.45 and 0.08 × 0.32; each drop clings, then slides down its cell in four quick hops with a little sway, and leaves a trail of tiny beads that stay on the glass and dry a short way behind it). Each drop bends the picture like a lens (the frame is sampled from the opposite side of the drop, so the view through it is upside down; mixed 55 % with the quarter-size blurred copy), with a dark rim and a sky glint (`dropLight`, ×0.25 at night). The hash has no sine (no banding on phone GPUs); both clocks wrap at 30 min. **Wetness** (`wetStep`): follows seasonlook's `rain` (drizzle ≈ 0.3, rain ≈ 1) with a 3 s rise and an 18 s drying time; it sets how many cells hold drops. Snow brings none. **Switch:** `settings.fxDrops` (default on), ⚙️ → 🎬 Premium look → 💧 Raindrops on the screen when it rains; gated like glow (`fxNow`: off in test mode and on Battery, and on Auto only on the two finest quality steps). Drops alone switch the post pass on (`anyFx`). **Reduce motion:** the sliding drops' clock stops, so they sit still while the beads still gather and dry. Album photos are taken without the post pass, so they show no drops.
- In game ☰ menu: Back to the farm, Farmers, **Home — switch career**, Controls, About, **Log out**.
- Join check (M8): the host only admits a peer whose username is owner/member; the first time a member joins, the host stores their PIN hash and requires it on later joins (trust on first use).
- `GameState.owner` + `GameState.members` (usernames); `FarmerId` = username (lower case).

> **Storm clouds (v0.63.0), M14 visual pass.** Cloud amount and darkness come from the weather's rain strength. The sky dome gets weather clouds (none when clear, broken grey in drizzle, a full dark lid in heavy rain); rain also dims the sun and greys the sky, fog and grade. The zoomed-out cloud layer turns storm grey and thicker, and ground cloud-cover scales with rain. Render-only: the sim and saves are unchanged.

> **Headset tabletop mode, step 1 (v0.64.0).** WebXR on Meta Quest (immersive-ar with passthrough, else immersive-vr), entered from a 🥽 button in the view buttons that shows only where `isSessionSupported` says yes. The farm stays in world metres; the player is scaled instead: the headset camera and controllers hang under a dolly scaled by s (world m per room m, 40–1300, start 180, about a phone's view on a 0.9 m table), so every world-space shader keeps working. Pure table maths in `render/xrtable.ts` (placement, one-hand grab-pan, two-hand zoom and twist about the hands' midpoint, thumbsticks, edge planes), unit-tested. The table's edges are global clipping planes (built-in materials, plus water, particles, rain and snow through `render/clip.ts`); the table base, rim, rays, signs and name cards use their own unclipped shaders. In the headset: no screen effects, grade quad, 2D overlay, cloud layer or haze; light grass, 8 crop shells, 1024 shadows, foveation; the quality ladder is frozen; the loop runs on the renderer's animation loop, so the headset drives every frame. Taps share the phone's tap logic (`tapAt`) and select with the usual 3D ring or field frame plus a floating name card. Step 2: the control bar and panels in 3D. Tested in an emulated Quest 3 (IWER, MR and VR), not yet on a real headset.

> **Headset fixes (v0.64.1).** `headsetKind(ua, arOk, vrOk)` (xrtable.ts, unit-tested with Quest 2/3, Pico, Pixel, iPhone and desktop user agents) decides the button: Android only in a Quest or Pico browser; MR only in a headset browser; else VR if supported. `XRMode.update` stops once B/Y has ended the session in the same frame (some browsers fire `end` synchronously), so clipping and `cam.xrDist` are not set again after `ended()` cleared them. The `visibilitychange` catch-up and co-op hand-off skip while in the headset.

> **Driving in the headset (v0.65.0).** The cab logic stays in `ui/drive.ts`: a `pad` input (steer, gas, brake) merges with the screen wheel, pedals and keys, and `xrView()` returns the dash and the tool buttons the screen would show now (same visibility, on/ready/disabled states and presses). `render/xr.ts` reads the triggers (right gas, left brake, analog) and left stick x (steer, 0.12 dead zone) while driving; the left stick then doesn't glide the map, only the grips move it, and taps are off. The table eases its centre onto the driven machine. Edge cards come from `edgeLayout()` (xrtable.ts, tested for no overlaps and reach): front = help / Drive / Leave, or dash / Exit cab / Leave; left = D N R L, Cruise, Straight; right = up to 12 tool buttons. A card presses by touch (the controller tip within its face, `poking()`, once until it leaves) or by ray + A/X (A/X re-places the table when the ray is on no card); the card under a ray grows 8 %. Load takes the good the silo holds most of (no grain picker in the headset yet). Entering the headset while driving keeps you in the cab.

> **Tow fixes (v0.65.1).** In a live session, a friend's machine moves as their phone reports it. When that friend sat in a stuck machine, their phone kept reporting it at the bottom of the hole, which undid the rope's drag every tenth of a second. Stuck or on a rope, the farm now decides where it is: poses only carry the wheel, pedal and engine, and the friend's phone follows the farm until it's free. The rope comes off only once the whole rig (machine and what it pulls) is half its length plus 3 m past every hole's rim, not as soon as its centre crosses it. The stuck driver's gas adds half its pull only when it pushes the way the rope pulls. Forward gas against a pull from behind used to count as help too, and then drove it straight back into the hole the moment it came free. A machine left half dragged out with no rope (untied, the tower's driver got out) settles back in stuck if it's still in the hole, or is free on firm ground. Before, it stayed frozen and nothing could free it.

> **Ploughing in D blows the engine again (v0.65.2), §23.** v0.60.0 counted a heavy tool in D only while the engine lugged for real, so a tractor with ≥ 1.5 × the tool's hp pulled it in D for good (Bramble 90 + 4 m plough at ~21 km/h). That broke the rule players knew: plough or cultivator down in the soil in D, on the gas (> 20 %), and the engine blows. Now `strainRate` (sim/engine.ts) builds strain for every tractor. At full rate (STRAIN_BLOW = 5 s) when the engine lugs, or when the tractor's hp ≤ 1.2 × the tool's. Otherwise at 1.2 × tool hp / tractor hp, never below STRAIN_MIN_RATE = 0.6, so the 400 hp Titan with the smallest tools blows in ~8.3 s. Easing off cools it as before; a full trailer in D still only lugs. Every tractor + plough/cultivator pair is tested: blows in D, never in L.

> **A more lived-in valley (v0.66.0).** Render only, no sim or save change. Ground macro texture: broad lush/pale drifts, small patches, dry spots; ground albedo scale (uTone 0.82) and a slight meadow desaturation, so the meadow reads as a natural green rather than the flat bright palette one; grass tufts share the tone. Yards (every POI): grit, lane from nearest road, turning rings, oil/wet spots, grass at the edges. Fields: uncut edge strip, worn earth at the gate. Tyre marks (render/tracks3d.ts): one mesh of up to 3200 quads, a quad per 0.7 m per tyre, colour and life by ground (grass 150 s, soil 420 s, ploughed 600 s, yard 240 s, snow 300 s), none on roads, in mud holes or under a working tool, cleared on a farm change; full for half their life then fading. Off in battery mode, below quality level 2 and in tests (the ground texture changes are not: they cost nothing per frame but a little more drawing at load). Real-phone frame cost and load time unmeasured.

> **Sharp farm yards (v0.66.1).** Render only. The four gravel yards are drawn into one atlas canvas at 5 px/m (about 1270×1275 px, ~8 MB on the GPU with mipmaps, ~0.3 s to draw at load on a desktop), which the ground shader samples inside each yard's rect (uniform arrays uYR/uYA, one lookup) over the macro colour; the macro keeps only the yards' broad patches for the far view. The paved town stays in the macro. Real-phone load time unmeasured.

> **Brighter, sunnier valley (v0.66.2).** Player feedback: v0.66 felt dark and dull. Ground tone uTone 0.82 → 0.88, meadow desaturation 0.2 → 0.06, palette grass #6EAF4E → #72B54F, gravel #A49272 → #B6A480, yard atlas patches and ruts a shade lighter. A trial at 0.93 / #78BE50 went back to the old neon look and was dropped.

> **Brighter still (v0.66.3).** Player asked for even brighter. uTone 0.88 → 0.97 with meadow desaturation 0.06 → 0.14 (brighter, not more saturated, so it stays off neon); palette grass #72B54F → #76BA54, gravel #B6A480 → #BEAC88.

> **Shorter tyre trails (v0.66.4).** Player asked for shorter trails to cut load. CAP 3200 → 900 quads, SEG 0.7 → 1.0 m, lives grass 150→20 s, yard 240→30, snow 300→40, soil 420→45, ploughed 600→60. Fade pass every 500 ms (was 250) over live marks only, uploading just the changed colour range (it used to upload the whole buffer, ~200 KB, four times a second); nothing to do when no mark is showing; draw range limited to slots used.

> **Steering end-stop haptic (v0.67.0).** New ui/haptics.ts `bump(strong)`: navigator.vibrate where it exists ([40,35,40] for strong), otherwise the iOS 18+ trick of clicking the label of a hidden `<input type=checkbox switch>` (one system tick; a second 70 ms later for strong; the second may not fire outside the touch handler). drive.ts fires it once when the wheel drag reaches ±lock (within 0.5°), re-armed when 10° back. Respects settings.haptics. Older iOS (17 and below) has no web haptics at all. Not yet tried on a real iPhone.

### 18.2 Registration (who "belongs" to a farm)
- Device identity: on first launch create `deviceFarmerProfile` in localStorage: `{ profileId: random 128-bit hex, gamertag, colour, keepsake }`. Gamertags only (P: never real names).
- A farm has `farmers: Farmer[]` keyed by `profileId`. When a new profile joins a farm for the first time, the host is asked "Add **EliteRush** to the farm as a farmer?" ✓ → `joinFarmer` command (journal: "EliteRush joined the farm! 🎉", album photo).
- Farm settings: "Anyone with the code can join" (default) / "Only registered farmers" (new profiles need host approval each time).
- 12 farmer colours (colour-blind safe set + pattern initials, §26).

### 18.3 Messages (network protocol, JSON, version field)
`hello{v, profile}`, `welcome{farmerId, farmMeta}`, `stateChunk{i, n, data}`, `ready`, `cmd{...}`, `bundle{tick, cmds}`, `hash{tick, h}`, `resyncReq`, `ping/pong`, `emote`, `chat`, `bye`.
- Version mismatch → friendly message "Please refresh to update the game".

---

## 19. Save system (browser storage now, cloud-ready later)

### 19.1 Decision (current)
- **All saves live in the browser (IndexedDB) on each device.** Cloud storage is explicitly **out of scope for now**, but the code must use a `SaveProvider` interface so a cloud provider can be added later without touching the sim/UI.

```ts
interface SaveProvider {
  list(): Promise<FarmMeta[]>;
  load(farmId: string): Promise<SaveBlob | null>;
  save(farmId: string, blob: SaveBlob): Promise<void>;
  remove(farmId: string): Promise<void>;
}
// v1: IndexedDbProvider. Later: CloudProvider (Supabase/Firebase/etc.)
```

### 19.2 Save contents
`SaveBlob = { formatVersion, farmId, rev, revBy (profileId), wallClockSavedAt, state (GameState JSON, gzip if available), photos stored separately keyed by farmId }`.
- `farmId`: random 128-bit hex at creation. `rev`: integer, +1 every save by whoever hosts. Also `lineage: string[]` = last 20 `(rev, revBy)` pairs to detect forks.

### 19.3 Mirrors — how friends continue without a cloud
- Every device that plays a farm (host or guest) keeps a **full local copy** ("mirror"), updated: on join (state transfer), every 60 s during multiplayer (guests serialise their own identical sim state — free, since lockstep), and on leave.
- **So any registered farmer can open the farm solo from their mirror** and keep playing while friends are offline.
- **Reconciling copies** when friends next meet:
  - On join, guest sends its mirror's `{farmId, rev, lineage}` in `hello`.
  - If the host's copy **descends** from the guest's (guest's latest rev is in host lineage) → normal join, guest's mirror replaced.
  - If the guest's copy is **newer and descends from host's** → host is offered: "**Yumpri** has a newer version of the farm (played 2 h ago). Continue from Yumpri's version?" ✓ → state is pulled from the guest and the session continues from it (journal/replay show Yumpri's work).
  - If the two copies **forked** (both played separately) → "The farm was played in two places. Pick which one continues:" showing both summaries (day, money, last farmer, what changed). The other copy is kept as a backup (`Backups` list), never deleted silently.
  - (v2 idea, not now: merge presence logs from both forks so no one's replay is lost — the unchosen fork's journal events are appended as "Alternate timeline" entries.)
- **Export / Import file** (bridge for async without meeting): Menu → Farm → **Export save** (`.farm` file = gzip JSON) → share via WhatsApp/Drive/AirDrop → friend → **Import** → same reconcile rules apply. Web Share API on phones.

### 19.4 Autosave & safety
- Autosave every 10 s (host and guests' mirrors every 60 s), on `visibilitychange`(hidden), `pagehide`, before any reconcile.
- Keep **3 rolling backups** per farm (last day boundary, last 1 h, last session start).
- Corrupt save → fall back to most recent backup automatically with a toast.
- `navigator.storage.persist()` requested after first farm creation (reduces eviction risk; explain in settings: "Saved in this browser. Export a backup now and then").
- Warning for iOS: Safari may clear storage of sites not visited for 7 days *unless installed to home screen*; show a one-time tip "Add to Home Screen to keep your farm safe" on iPhone.

### 19.5 Migrations
`formatVersion` integer. `migrate.ts` holds an ordered list `[fromVersion → fn]`. Every data-shape change bumps the version and adds a migration + test with a fixture save.

> **Built in M6 (notes):** offline catch-up is the `catchUp` command (`src/sim/catchup.ts`), sent once when a farm opens with the real time since its last save — deterministic, ~0.5 ms for 3 game days. Hired jobs and freight trucks get the real time away (capped at 20 min) to finish; the calendar then advances in pieces so each crossed 06:00 bill (upkeep at 50%, §9.5) and midnight price move happens in order. Intermediate events are folded into one `away` event that drives the "While you were away" card (the friends' replay is M7). Backups add a 4th slot, `replaced`, holding the copy that lost an import or a restore, so nothing is silently deleted (§19.3). A restored backup counts as saved at the moment of restoring (no catch-up for going back in time); an imported file keeps its own save time, so the time a shared farm sat counts. Crop timers remain game-time (wheat ≈ 36 real min while playing); real-time growth is now the owner's farm setting (see §5.3).

---

## 20. Controls

### 20.1 Shared concepts
- **Selection-free primary flow:** tap a *thing* (field, vehicle, building, animal pen, sign, crate) → **context card** slides up with the actions for it. No box selection needed (farming isn't an RTS).
- **Camera:** pan, zoom (0.5×–2.5×), optional rotate in 90° steps (buttons ⟲ ⟳; the iso view re-projects), **follow** mode when a vehicle is selected (camera smoothly follows; drag to break follow, "⌖ Follow" button to resume).
- Long actions always show a **cancel**.

### 20.2 Phone portrait (primary)
| Gesture | Result |
|---|---|
| Tap | Select thing → context card |
| Tap empty ground | Close card / deselect |
| One-finger drag | Pan |
| Pinch | Zoom |
| Two-finger twist | (disabled; rotate via buttons) |
| Long press (400 ms) on a vehicle | Quick radial menu: Follow, Drive, Go home, Park here |
| Long press on map with vehicle selected | "Drive here" (yellow pin marker) |
| Swipe up on card | Expand card (details) |
| Swipe down on card | Collapse |
| Thumb joystick (Drive mode) | Steer; big ⬇/⬆ implement button on the right |
| Double tap | Zoom in step |
- All buttons ≥ 44 × 44 pt. Thumb zone: primary actions in the bottom 40% of the screen.
- Haptics (`navigator.vibrate` where supported — not on iOS Safari; iOS just skips): 10 ms tick on button press, 30 ms on job complete, pattern on level up.

### 20.3 Phone landscape / tablet
- Same gestures; context card becomes a **side sheet on the right** (width 340 px); joystick bottom-left, implement button bottom-right.

### 20.4 PC (mouse & keyboard)
| Input | Result |
|---|---|
| Left click | Select → context card (docked bottom-right panel) |
| Right click on map with vehicle selected | Drive here |
| Right click on field with vehicle selected | "Work this field" quick menu |
| Mouse drag (left) on empty ground / middle drag | Pan |
| Wheel | Zoom (towards cursor) |
| WASD / arrows | Pan camera (or drive in Drive mode) |
| E / Q | Enter / leave drive mode |
| Space | Raise/lower implement (drive mode) |
| Tab | Cycle own vehicles |
| F | Follow selected |
| M | Market · J Journal · B Build · L Land · K Contracts · P Photo |
| Esc | Close panels / menu |
| 1–9 | Quick job suggestions |
| Edge-scroll | Off by default (option) |

---

## 21. UI — screens, layouts, components

### 21.1 Visual language
- Warm, cosy, rounded. Panels: cream paper `#FFF7E6` with 2 px soft brown outline `#8A6A45`, radius 16, soft shadow. Accent green `#5BAA45`, coin gold `#F2B632`, sky blue `#7FC8F8`, alert coral `#F06B5A`.
- Font: system stack (`-apple-system, Segoe UI, Roboto, …`), headings 700 weight, numbers tabular-nums.
- Icons: all drawn procedurally into small canvases at startup (crop icons, goods, tools) and cached as data URLs for `<img>` in DOM. Emoji used only in text lines (journal) where native look is acceptable.
- Buttons squash on press (scale 0.94, 80 ms) and bounce back (spring, §23).

### 21.2 Portrait HUD layout
```
+--------------------------------------+
| ☰  🪙 48,230   ⭐ Lv 7 ▓▓▓░  ☀ D41 Spr 10:24 |  <- top bar (safe-area aware)
| (👤Hsay)(👤Vortex•online)      📖 📷 |  <- presence strip: online/recent avatars; journal; camera
|                                      |
|                                      |
|            WORLD (≈70%)              |
|                                      |
|   [active job chips, top-left stack] |
|   🚜 Plough F2 ▓▓▓▓░ 64%  ✕          |
|                                      |
|                         ⌖  ⟲ ⟳      |  <- camera buttons (right edge)
+--------------------------------------+
| ⚡ Quick jobs (2)  ˄                  |  <- collapsible Quick Jobs card
| [Harvest F4 · 2m · +3.2k] [Collect…] |
+--------------------------------------+
| 🏠Farm  🛒Market  🔨Build  📋Orders  🗺Land |  <- bottom tab bar
+--------------------------------------+
```
- Context card (when something is selected) replaces the Quick Jobs card area and can expand to 60% height.
- **Hide the HUD (👁, top of the camera buttons, v0.30.0):** one tap hides the top bar, goal pill, tools, job chips, camera buttons and tab bar; only the farmers online stay at the top left, plus the eye to bring it all back. Cards and toasts still appear when needed. The cab's eye on a phone is the same switch, and the driving controls always stay. Saved per device (`ra.hudHidden`).

### 21.3 Landscape / PC HUD
- Top bar across, tab bar becomes a vertical icon rail on the left, context card docked right, Quick Jobs as a small floating card bottom-centre, minimap (optional toggle) bottom-left on PC.

### 21.4 Screens & panels list
| Screen/Panel | Content |
|---|---|
| **Main menu** | Big farm illustration (procedural, animated), buttons: Continue *(farm name)*, My Farms, Join a Friend, New Farm, Settings, Credits. Footer "A Game by RTE." |
| **New Farm wizard** | Farm name, flag (colour + emblem of 12), difficulty (Relaxed: start 20k money / Standard: 6k + loan / Tough: 2k + loan), wallet mode (shared/separate), your gamertag/colour/keepsake (if first time) |
| **My Farms** | Cards per local farm: name, day, level, money, farmers avatars, last played "by Yumpri 2 h ago", buttons Play / Host / Export / Backups / Delete (confirm by typing farm name) |
| **Join** | Code input (5 chars, big keyboard-friendly), recent hosts |
| **Lobby/online panel** | Code to share (copy + share button), farmers online, approve newcomers, kick (host) |
| **Context cards** | Field, Vehicle, Implement, Building, Pen, Production, Storage, Sign, Crate, Animal, NPC field |
| **Job confirm sheet** | Op, chosen machine combo (change ▾), estimated time, cost, expected result (e.g. "≈ 1,540 L wheat"), driver: me / worker (▾), Go |
| **Market** | Goods list with stock, best price, trend arrow, sparkline; good detail: chart 24 days, sell slider, sell points comparison, star alert |
| **Shop** | Tabs: Tractors, Harvesters, Tools, Trailers, Utility, Animals, Buildings, Decor; cards with a slowly rotating procedural 3D-ish preview, stats bars, price, Buy / Lease |
| **Build mode** | Category bar, ghost placement, ✓ ✕ ⟳ toolbar |
| **Land** | Map overlay of all fields: owned (farm colour), for sale (price tags), locked (level lock) |
| **Orders & Contracts** | Order board cards; Contracts tab; Big Jobs banner |
| **Animals** | Pens list with food/water/happiness bars, collect all |
| **Production** | Buildings list, recipe toggles, input/output stock |
| **Workers** | Hired workers, task, routines editor |
| **Finance** | §9.6 |
| **Journal** | §17.4 |
| **Notice board** | §17.5 |
| **Album** | §17.7 |
| **Farm Book** | §15.4 |
| **Farmers** | list of registered farmers: colour, keepsake, title, stats (fun) |
| **Settings** | §26 |
| **Help** | Controls (touch/PC adaptive like Realm of Clans), FAQ "Where is my farm saved?" |
| **Replay player** | §17.1 |
| **Level-up / Unlock modal** | §15.2 |
| **Credits** | Reuse the Realm of Clans credits style (night sky, rooftop, friend stars) with a farm horizon at the end: "From the rooftop to our own fields." Gamertags only. |

### 21.5 Components
Toasts (top-centre, max 3 stacked, 2.5 s), floating numbers (world-space "+320 🪙"), progress bars (rounded, animated fill with shine sweep), counters (rolling digits), tooltips (desktop hover / long press on touch), confirm sheet, chips, tabs, sliders (big thumbs), steppers, sparkline mini-charts (canvas).

---

## 22. Graphics & art specification

### 22.1 Style
- **Cartoon, soft, bright, cosy.** Chunky proportions (wheels big, cabins rounded), thick soft outlines (1.5 px darker tone of the fill, not black), simple 3-tone shading (light / base / shade), ambient-occlusion-like dark blob shadows under objects.
- Palette master list in Appendix C. Each season has a ground palette.

### 22.2 Projection & camera
- **Isometric-style 2:1 dimetric projection** (the "45° view"): `screenX = (x − y) × s`, `screenY = (x + y) × 0.5 × s − z × s`, where `s` = **6 px per metre at zoom 1** (the starter field is then about 480 px wide on screen, fitting a portrait phone at zoom ≈ 0.8). Zoom range 0.5×–2.5×.
- Camera rotation (90° steps) applied before projection (rotate world coordinates around camera centre).
- **Ground layer** rendering uses `ctx.setTransform(a,b,c,d,e,f)` with the iso matrix so ground can be drawn in world space as plain rectangles (fields, roads, cells) — fast and simple.
- **Objects** (vehicles, buildings, trees, animals) drawn as **sprites** in screen space, sorted by depth `(x + y)` world (+ small z bias), anchored at their ground footprint.
- **Culling:** only draw what's within the view rectangle + margin. Ground chunks (64×64 m) are pre-rendered to offscreen canvases per field state and redrawn only when dirty.

### 22.3 Layers (draw order)
1. Sky gradient fill (for edges when zoomed out; time-of-day tinted).
2. Ground chunks: grass base (noise-dithered 3 tones), dirt paths, roads (asphalt grey with dashed centre line, gravel farm roads), river (animated waves, shoreline foam), ponds.
3. Fields: per state textures (§22.6), coverage cells, tyre tracks decals, windrows.
4. Shadows (blob ellipses).
5. Depth-sorted sprites: trees, fences, buildings, vehicles, animals, people, bales, signs.
6. Particles: dust, chaff, seeds, grain streams, smoke, water spray, sparkles, coins, leaves, rain, snow.
7. Weather overlay (rain streaks, fog gradient), day/night colour grading (multiply/overlay rect with time-of-day colour), light sprites at night (additive glow for windows, headlights, lamps, fireflies).
8. World-space UI: name tags, field labels/progress rings, floating numbers, path previews, placement ghosts.
9. DOM HUD.

### 22.4 Procedural "box models" → sprites
To get 3D-looking vehicles in any of 16 directions without image files:
- A model = list of primitives in a local 3D frame (metres): `box {x,y,z,w,l,h, colour, roundness}`, `cylinder {x,y,z, r, w, axis, colour}` (wheels, tanks), `wedge`, `sphere` (lights, heads).
- At startup (and lazily per zoom bucket), render each model to an offscreen canvas for **16 headings** (every 22.5°) using a tiny painter's-algorithm projector: compute visible faces, fill polygons with face shading (top = light, side facing light = base, other = shade), outline, add highlights (glass reflections stripe), decals (brand stripe, number).
- Wheels rotate visually by drawing tread marks offset by `distance travelled` (animated per frame via 3 tread phases pre-rendered).
- Implement models attach at a hitch point; trailers articulate (separate heading).
- Cache: models × 16 headings × 3 zoom buckets (0.75, 1.25, 2.0) ≈ fine (< 20 MB). Pre-render progressively in idle callbacks; fallback to the nearest available heading.
- **Required models:** each tractor (5), harvesters (5) + headers, each implement type, trailers, pickup, telehandler, delivery truck, NPC harvester, NPC tractors, cars (town traffic decor), buildings (house ×5 tiers, shed, silo, barn, coop, pasture fence, cow barn, sty, mill, bakery, dairy, oil mill, sugar mill, spinnery, jam kitchen, washing bay, board, mailbox, flag, farm shop, town buildings), animals (chicken, sheep, cow, pig — 8 headings, 3–4 frame walk/idle cycles generated by limb offsets), farmer avatar (cap in farmer colour), dog, birds, decorations (40).
- **Vehicles' style details:** exhaust pipe with smoke anchor, beacon light (orange, flashes on road), headlights (night), mud overlay layer (alpha = dirt 0–1).

### 22.5 Terrain detail
- Grass: base colour + 2 noise layers (blue-noise dots for flowers in spring/summer, tufts sprites near fences).
- Trees: 4 types (round oak, pine, birch, fruit tree) drawn as layered blobs with season colours (autumn orange/red, winter bare branches + snow caps). Gentle sway (sine on top blob offset, render only).
- Hedges along field edges, fences around pastures.

### 22.6 Field state visuals (the most important art)
| State | Look |
|---|---|
| STUBBLE | light straw-brown base `#C9B07A` with short vertical stubble ticks in rows |
| CULTIVATED | medium brown `#8B5E3C` with fine crumbly noise; cultivated cells darker than stubble |
| PLOUGHED | rich dark brown `#6B4329` with **pronounced furrow stripes** along working direction (2 m period, light/dark band) |
| SOWN | cultivated + faint seed-row lines `#7A5233` |
| GROW1 | rows of tiny green dots (2 px) sprouting (pop-in animation per cell when stage reached, staggered wave across field) |
| GROW2 | denser leafy rows, crop-specific colour |
| GROW3 | tall crop, colour shifting toward ripe; for grains, wind wave (sinusoidal brightness band moving across field, render-only) |
| READY | full ripe colour, sparkle every few seconds, wind waves, for corn tall stalks sprites at field border |
| Harvested cell | instantly switches to STUBBLE look with chaff particles |
| GRASS | lush green with mown stripes (alternating shade by lane) after mowing |
| Windrows | lines of strands (hay = green-yellow, straw = pale yellow) |
| Fertilised | brief white speckle that sinks in over 2 s |
- Coverage painting happens per 2 m cell in real time behind the implement — must look like painting the field.
- Crop height rendering at zoom ≥ 1: rows of small vertical strokes drawn in world space with a cheap per-chunk cache; at zoom < 1 flat colour.

### 22.7 Lighting & time of day
- Time-of-day colour grade (multiply): dawn `#FFD7B0` 25%, day none, dusk `#FF9E6E` 30%, night `#2B3A6B` 55%. Sun shadow direction/length changes slightly (blob shadow offset).
- Night: headlights cones (additive gradient), window glows, street lamps, stars in sky at edges, fireflies over fields in summer.

### 22.8 Particles (pooled, max 1,500 on phone, 4,000 on PC)
Dust (tillage, dry), mud clumps (wet), chaff (harvest), seed sprinkles, fertiliser puffs, grain stream (unloading: tapered polyline of grain dots with gravity), smoke (exhaust: grey puffs, bigger under load), water spray (washing), sparkles (ready crops, perfect), coins (sale), hearts (petting), confetti (level up), leaves (autumn wind), rain, snow, butterflies, birds (flock following ploughs).

### 22.9 Performance rules
Pre-render everything static; cache ground chunks; batch same-colour fills; avoid `shadowBlur` (use pre-rendered glow sprites); limit canvas size to `devicePixelRatio ≤ 2`; dynamic resolution (drop to 1.5 then 1.0 DPR if frame time > 22 ms for 2 s).

---

> **Changed — long days, short nights (2026-12-14, game v0.47.0):** the clock is unchanged; the sun's path is (`src/data/daylight.ts`). Sunrise 04:15, sunset 21:15; the sun's elevation is one continuous curve over 24 h (a 58° arc by day, a shallow 18° dip by night), so light fades smoothly — the old curve jumped from the horizon to −12° at sunset, which made night fall at once. Full light to ~19:00, golden evening, dusk 21:00–22:30; dark (night > 0.9) ≈ 21 % of the day. Night sounds, night music and the 🌙 icon use the same hours (`isDark`: 22:00–03:30).

## 23. "Juice" — making every task satisfying

Rule: **every action gets (1) immediate visual feedback, (2) a sound, (3) a reward moment at completion.** Specific spec per action:

| Action | Start feedback | During | Completion |
|---|---|---|---|
| Tap any button | squash 0.94 + click tick + 10 ms haptic | — | — |
| Start a job | machine engine starts (cough for Old Rusty, roar for big ones), exhaust puff, beacon flash, camera swoops to follow (if enabled) | coverage painting, implement-specific particles & sound loop, progress ring on field fills smoothly | soft "thunk" (implement up), field outline glow pulse, floating "+XP", journal line slides in, chime |
| Plough | blade drop clank | dark furrow stripes rolling out, birds follow the plough (2–5 gulls landing behind), soil crunch loop | "Fresh soil" sparkle sweep across field |
| Sow | hopper lid click | seed dots sprinkle, gentle patter loop | within 2 s, sprouts pop up row-by-row in a wave (plink notes rising in pitch) |
| Fertilise | spreader spin-up whirr | white fan of particles | field shimmer, "+30% yield" tag |
| Harvest | header spin-up whoosh | crop disappears in a wave, chaff cloud, **grain stream into tank** with filling sound rising in pitch as tank fills, tank gauge on vehicle bounces | "Full!" bounce; at field end: total "🌾 1,540 L" big number count-up; "Perfect Yield ✨" if applicable |
| Unload | auger swing whirr | thick grain stream arcing into trailer/silo, pile grows visibly | silo fill bar animates, satisfying "pour stop" |
| Sell | truck horn toot | truck drives off, coin trail | coins fly to wallet, counter rolls with ka-ching, "📈 Great price!" if ≥ 110% of base |
| Buy machine | cash register | new machine drives in from the road, horn toot, ribbon on it | confetti, nameplate stamp "Bought by Yumpri" |
| Buy field | stamp | "SOLD" sign flips to farm flag, hedge colour animates | journal + album photo for big fields |
| Build | placement thud | scaffolding animation 1.5 s with hammer sounds | reveal poof + sparkle |
| Collect eggs/wool/milk | basket lift | items fly into storage in an arc with rising plinks (pitch up per item, capped) | count tag "+24 🥚" |
| Feed animals | wheelbarrow squeak | food pours into trough | animals run to trough, happy sounds, hearts |
| Pet animal | — | — | heart pop, animal-specific happy sound, tiny hop |
| Production done | — | conveyor items slide | "ding", pallet pops out |
| Order fulfilled | card stamp "DONE" | van drives off | reward coins + XP burst, NPC portrait smiles, reputation heart fills |
| Level up | — | — | screen-wide golden ring burst, fanfare (3 s), unlock card |
| Wash machine | spray hiss | mud washes off in streaks (alpha mask wipe) | sparkle + "squeaky clean" glint |
| Gift unwrap | crate wiggle | ribbon pulls, lid pops | items fly out, friend's name in confetti |
| Thanks | — | — | small heart floats to the friend's avatar |

**General juice tools:** spring animations (`stiffness 300, damping 20`), easing outBack for pop-ins, number count-ups (0.6–1.2 s, ease-out), screen micro-shake **only** for big moments (max 3 px, disabled with Reduce Motion), pitch variation ±5% on repeated sounds to avoid fatigue, rising-pitch sequences for chains (collect streak).

**Anti-annoyance rules:** no sound louder than music −3 dB except fanfares; repeated toasts merge ("+3 orders done"); big celebrations max once per 30 s (queue otherwise); every modal has a close within 0.5 s of appearing; tutorial hints never repeat once acted on.

---

## 24. Audio specification (all synthesised, WebAudio)

### 24.1 Engine & unlock
- One `AudioContext` created on first user gesture; iOS unlock exactly like Realm of Clans: `navigator.audioSession.type = 'playback'` when available, resume + 1-sample silent buffer on `touchend/click/keydown/mousedown`, suspend on hidden / resume on visible, `webkitAudioContext` fallback.
- Bus graph: `master → compressor (threshold −14 dB, ratio 3) → destination`; sub-buses: `music`, `sfx`, `ambience`, `engines` each with gain (settings sliders).
- **Positional audio (simple):** for world sounds, gain = `clamp(1 − dist/80 m)` relative to camera centre × zoom factor; stereo pan = horizontal screen position (−0.8..0.8) via `StereoPannerNode`.
- Voice limit: 24 simultaneous sfx; oldest/quietest culled.

### 24.2 Vehicle engine synth (per audible vehicle, max 4 loops)
- Oscillators: `sawtooth` at `f0` + `square` at `f0/2` (sub) → `lowpass` (cutoff 600–2,400 Hz by load) → `waveshaper` (soft clip) → gain.
- `f0 = idleHz + (maxHz − idleHz) × throttle`, idle 32 Hz (big) – 48 Hz (small), max ×2.4. Load adds +200 Hz cutoff and slight pitch dip (−4%).
- "Chug" amplitude modulation: LFO at `f0/4` depth 0.3 (gives diesel thump).
- Old Rusty: extra random pitch wobble (±3%, 2 Hz) + occasional backfire pop (noise burst 40 ms, 1 per 20 s).
- Start: cranking (3 noise bursts 120 ms + rising f0) then engine. Stop: f0 falls over 600 ms to 0.
- Implement sound layers (looped noise filtered): plough soil crunch (bandpass 300 Hz Q1, noise, AM 6 Hz), cultivator rattle (bandpass 1.2 kHz + metallic ticks), seeder patter (highpass 3 kHz noise grains at 25/s), harvester whirr (bandpass 180 Hz saw + chaff noise 2 kHz), mower hiss, baler thump every 1.2 s, grain stream (pink noise lowpass 1.5 kHz, amplitude by flow).

### 24.3 SFX recipe list (`src/audio/sfx.ts`)
| ID | Recipe (short) |
|---|---|
| click | sine 1,200 Hz 20 ms + 2 kHz click, gain env 2/30 ms |
| tab | triangle 660→880 Hz 60 ms |
| open_card | soft "whoosh" (noise bandpass sweep 400→1,600 Hz, 150 ms) |
| close_card | sweep 1,600→400 Hz 120 ms |
| coin | two sines 1,568 + 2,093 Hz, 90 ms each staggered 40 ms, bell env |
| kaching | coin ×3 + noise ring 6 kHz 200 ms |
| plink(n) | sine 880 × 2^(n/12) Hz 70 ms (rising chains) |
| chime | triad (C6 E6 G6) bell env 600 ms |
| fanfare | 3-note brass-ish (saw + lowpass) C5–E5–G5–C6, 1.6 s with snare noise hits |
| thunk | sine 90 Hz 120 ms pitch drop + noise 60 ms |
| clank | metallic: 3 inharmonic sines (523, 1,377, 2,411 Hz) short decay |
| stamp | noise burst lowpass 800 Hz 80 ms + sine 140 Hz |
| horn | 2 square waves 349 + 440 Hz 400 ms, lowpass 1.8 kHz |
| cash_register | clank + bell 2,637 Hz 300 ms |
| hammer | thunk short ×3 randomized |
| poof | noise lowpass sweep 2k→300 Hz 300 ms |
| sparkle | 5 random high sines 2–4 kHz 40 ms each over 300 ms |
| pour | pink noise lowpass 1.2 kHz with amplitude flutter |
| spray | white noise highpass 2.5 kHz |
| hiss/steam | noise highpass 4 kHz short |
| cluck/baa/moo/oink | formant synthesis: cow = saw 110 Hz → bandpass 400/900 Hz, pitch glide 110→95, 900 ms; sheep = saw 220 Hz + vibrato 7 Hz, bandpass 700 Hz, 600 ms; chicken = square 600→900 Hz chirps ×3; pig = noise+saw 140 Hz grunts ×2 |
| dog_bark | saw 300→220 Hz 120 ms + noise, ×2 |
| bird_chirp | sine sweeps 3→5 kHz 60 ms clusters |
| gull | saw 900→700 Hz 300 ms bandpass |
| heart | sine 1,046 + 1,318 Hz soft 150 ms |
| unwrap | paper rustle (noise bursts bandpass 3 kHz) + pop |
| error | two sines 300/260 Hz 150 ms |
| level_up | fanfare + sparkle |
| photo | shutter: noise 20 ms + click |

### 24.4 Ambience (looping, crossfaded by time/weather/season)
- **Day:** wind bed (pink noise lowpass 500 Hz, slow LFO), random birdsong (chirps scheduled 2–6 s apart, stereo random), distant cows (rare).
- **Night:** crickets (sine 4.2 kHz pulsing 12 Hz AM, two voices), occasional owl (sine 400 Hz "hoo-hoo"), frogs near river.
- **Rain:** noise layers (lowpass 1 kHz + highpass 6 kHz drips).
- **Winter:** softer wind, no crickets, occasional crow.
- **River:** bandpass noise near water (positional).

### 24.5 Music (generative, cosy, never repetitive)
- Tempo 78–92 BPM, key changes by season (Spring G major, Summer D major, Autumn E minor/G major, Winter C major soft).
- Instruments (synth): **plucked guitar** (Karplus-Strong: noise burst → delay line with lowpass feedback), **soft pad** (detuned triangles + slow attack 1.5 s), **music-box/glock** (sine + 2.76× partial, bell env), **light bass** (triangle), **brush percussion** (noise shaped, optional at day only).
- Structure: chord progressions from a curated list per mood (e.g. I–V–vi–IV, I–iii–IV–V, vi–IV–I–V), 8-bar phrases; melody generated from chord tones + passing notes with a seeded RNG, motif repetition (A A' B A) so it feels composed.
- **Layers by activity:** calm (pad + pluck) when idle; adds glock melody when working; adds light percussion during long sessions with multiple friends online; night = pad + sparse glock only.
- Music ducks −6 dB during fanfares; silence gaps of 20–60 s between pieces (only ambience) to avoid fatigue.
- **Main menu theme:** fixed (non-random) 32-bar warm tune in G major on pluck + pad — the game's identity.
- **Replay theme:** a short nostalgic phrase (pad + music box) under the "While you were away" sequence — the emotional signature of the game.

---

## 25. Onboarding & tutorial

### 25.1 Story intro (skippable, 4 cards, 20 s)
1. Night rooftop, friends looking at the stars (reuses credits art style): *"We always said we'd do something together one day."*
2. *"Years later, scattered across towns and time zones…"*
3. *"…we pooled our savings and bought an old farm in Willowbrook Valley."* (farm illustration, Old Rusty smoke puff)
4. *"Now anyone of us can open it, anytime, and keep it growing. Let's go!"*

### 25.2 Guided first 10 minutes (hint arrows, Grandpa Ike as the friendly neighbour guide via small speech bubbles)
1. Tap **Old Rusty** (bouncing arrow) → "That's our tractor. It's old, but it works!"
2. Tap **Field 1** → card → **Cultivate** → Go (camera follows) — completion juice.
3. **Sow wheat** (seeder auto-chosen) → sprouts pop.
4. Time-skip offer for tutorial only: "Crops take a few game days to grow. Grandpa Ike lends you his ready field (F2 starts READY in tutorial)." → **Hire contractor harvest** on F2 → grain flows into silo.
5. **Sell** wheat via Market → truck, coins.
6. **Order board**: fulfil Mabel's starter order (wheat 500 L) → reputation heart.
7. **Quick Jobs** card explained in one bubble; **Journal & Mailbox** explained in one bubble: "Your friends' work shows up here."
8. **Invite friends**: "Open farm to friends" button highlighted with code share — or "Later".
- Tutorial progress stored per farmer; each step can be skipped; total ≤ 10 min. Afterwards hints appear contextually once (e.g. first time animals unlock).

---

## 26. Settings & accessibility

- **Audio:** master, music, sfx, ambience, engines sliders; mute when hidden (default on).
- **Graphics:** quality (Low/Medium/High: particles, DPR, crop detail), show FPS, reduce motion (no shake, fewer particles, instant camera moves), night darkness (0–100%).
- **Controls:** camera follow default, edge scroll (PC), joystick side (left/right), haptics on/off, invert pan.
- **Gameplay:** auto-replay on open (on/off), quick-sell confirmation, auto-unload default (silo/sell/trailer), tutorial hints reset.
- **Text size:** 90%–130%.
- **Colour-blind safe:** farmer colours chosen from a CB-safe set and each farmer also has a **pattern** (stripes/dots/none) and initials on tags; crop states distinguishable by texture not just colour.
- **Language:** English (all strings in `src/i18n/en.ts` for later translation).
- **Profile:** gamertag, colour, keepsake (changes propagate to farms on next join).
- **Storage:** "Your farms are saved in this browser" + Export all, storage used, request persistent storage.
- **Fresh start:** "Clear cache & restart" saves, then clears the service worker, Cache Storage, cookies and session storage and reloads with a cache-busting `?fresh=` address (tidied away on load) — the only way to force an update in a home-screen web app, which has no refresh button. Farms stay. "Erase everything on this phone…" (two taps) also clears localStorage and IndexedDB; online farms return on sign-in.

---

## 27. Data model (TypeScript, `src/sim/state.ts`)

```ts
type Id = number;               // sequential per farm, from state.nextId
type FarmerId = string;         // profileId (hex)
type Vec = { x: number; y: number };

interface GameState {
  formatVersion: number;
  farmId: string;
  name: string;
  flag: { colour: string; emblem: number };
  settings: { difficulty: 'relaxed'|'standard'|'tough'; wallet: 'shared'|'separate'; openJoin: boolean; timeSpeed: 1|2|3 };
  tick: number;
  clock: { day: number; minute: number };   // minute 0..1439 (float in 0.2 steps)
  weather: { today: Weather; tomorrow: Weather };
  rng: number;                               // mulberry32 state
  nextId: Id;
  money: number;                             // shared wallet (int)
  wallets: Record<FarmerId, number>;         // separate mode only
  loan: number;
  farmers: Farmer[];
  fields: Field[];
  vehicles: Vehicle[];                       // tractors, harvesters, trailers, implements (implements are vehicles w/o engine)
  jobs: Job[];
  storage: Record<GoodId, number>;           // litres / pieces
  capacity: { silo: number; root: number; barnSlots: number; silage: number };
  bales: Bale[];                             // world objects
  buildings: Building[];
  pens: Pen[];
  animals: Animal[];                         // named/individual for small counts; pens also keep counts
  production: ProductionState[];
  workers: Worker[];
  routines: Routine[];
  market: { trend: Record<GoodId, number>; event?: MarketEvent; history: Record<GoodId, number[]> }; // history: 24 days of prices
  orders: Order[];
  contracts: Contract[];
  trucks: Truck[];                           // Valley Freight deliveries in transit
  progression: { xp: number; level: number; stars: number; book: BookEntry[]; reputation: Record<NpcId, number>; unlocked: string[] };
  presence: {
    log: PresenceEvent[];                    // ring buffer
    notes: Note[];
    gifts: Gift[];
    goals: SavingGoal[];
    titles: Record<FarmerId, { title: string; week: number }>;
  };
  decor: Decor[];
  finance: { ledger: LedgerDay[] };          // last 48 days aggregated
  tutorial: Record<FarmerId, number>;
}

interface Farmer { id: FarmerId; tag: string; colour: string; pattern: 0|1|2; keepsake: string;
  joinedDay: number; lastSeenTick: number; lastSeenWall: number; stats: FarmerStats; }
interface FarmerStats { xp: number; minutes: number; harvestedL: number; fieldsWorked: number; sold: number;
  thanksGiven: number; thanksGot: number; jobsForOthers: number; nightMinutes: number; earlyMinutes: number; animalCare: number; }

type FieldStateName = 'STUBBLE'|'CULTIVATED'|'PLOUGHED'|'SOWN'|'GROW1'|'GROW2'|'GROW3'|'READY'|'GRASS_SHORT'|'GRASS_MID'|'GRASS_READY';
interface Field { id: Id; num: number; rect: { x: number; y: number; w: number; h: number };
  owned: boolean; price: number; soil: number; unlockLevel: number;
  state: FieldStateName; crop: CropId | null; growth: number; fertilised: boolean; ploughed: boolean;
  perfect: boolean; sownBy?: FarmerId; sownDay?: number; lastWorkedBy?: FarmerId; inSeason: boolean;
  windrow?: { good: 'straw'|'hay'|'grass'; litres: number; mask: string /* base64 */ };
  tint?: string /* base64 per-cell farmer index for traces */; }

interface Vehicle { id: Id; model: MachineId; kind: 'tractor'|'harvester'|'implement'|'trailer'|'utility';
  pos: Vec; dir: Vec; speed: number; mode: 'parked'|'driving'|'working'|'unloading'|'waiting';
  path: Vec[]; attachedTo?: Id; implement?: Id; trailer?: Id; lowered: boolean;
  tank: { good?: GoodId; litres: number }; dirt: number; boughtBy?: FarmerId; boughtDay?: number;
  user?: FarmerId | `w${Id}`; lastDriver?: FarmerId; parkedTick: number; leased?: { returnDay: number }; header?: 'grain'|'corn'; }

interface Job { id: Id; kind: 'cultivate'|'plough'|'sow'|'fertilise'|'harvest'|'mow'|'bale'|'forage'|'contract';
  fieldId: Id; crop?: CropId; vehicles: Id[]; by: FarmerId | `w${Id}`; startedBy: FarmerId;
  mask: string; covered: number; total: number; lanes: Vec[][]; laneIdx: number; phase: 'route'|'work'|'unload'|'return'|'done';
  unloadMode: 'trailer'|'silo'|'sell'; cost: number; }

interface PresenceEvent { t: number; day: number; wall: number; who: FarmerId | 'sys' | `w${Id}`; k: string; d: any; }
interface Note { id: Id; by: FarmerId; text: string; fieldId?: Id; good?: GoodId; claimedBy?: FarmerId; done?: boolean; wall: number; }
interface Gift { id: Id; from: FarmerId; to: FarmerId[]; goods: Record<GoodId, number>; coins: number; flower: boolean; opened: FarmerId[]; wall: number; }
interface SavingGoal { id: Id; by: FarmerId; item: string; target: number; createdWall: number; contributors: Record<FarmerId, number>; done?: boolean; }
// …Order, Contract, Building, Pen, Animal, ProductionState, Worker, Routine, Truck, Decor, Bale, LedgerDay, BookEntry as described in sections 8–17.
```

---

## 28. Commands (`src/sim/commands.ts`)

All commands: `{ type, by: FarmerId, ...payload }`. Validated in `apply` (invalid commands are ignored and, locally, show an error toast). Full list:

```
// Session / meta
joinFarmer{profile}  leaveFarmer{}  catchUp{awayMs, nowWall}  setTimeSpeed{s}  pause{on}  setSetting{key,val}  heartbeat{wall}
// Fields & jobs
startJob{kind, fieldId, vehicles[], crop?, unloadMode, driver: 'me'|workerId}  cancelJob{jobId}
setJobUnload{jobId, mode}  hireContractor{fieldId}
// Vehicles
driveTo{vid, x, y}  drive{vid, ax, ay, lower}  enter{vid}  exit{vid}  attach{tractor, implement}  detach{tractor}
park{vid}  goHome{vid}  wash{vid}  setHeader{vid, header}  setStrawMode{vid, mode}  unload{vid, target}
// Economy
buyMachine{model, lease}  sellMachine{vid}  buyField{fieldId}  sellField{fieldId}  sell{good, amount, mode:'quick'}
takeLoan{amount}  repayLoan{amount}  buyGood{good, amount}  setPriceAlert{good, price}
// Orders & contracts
fulfilOrder{orderId}  discardOrder{orderId}  acceptContract{id}  cancelContract{id}
// Buildings & decor
build{type, x, y, rot}  moveBuilding{id, x, y, rot}  sellBuilding{id}  upgradeBuilding{id}  placeDecor{type,x,y,rot,text?}  removeDecor{id}
// Animals
buyAnimals{penId, n}  sellAnimals{penId, n}  feedFromStorage{penId}  collect{penId}  pet{animalId}  nameAnimal{animalId, name}
// Production
setRecipe{buildingId, slot, recipeId, on}  setAutoSell{buildingId, on}
// Workers
hireWorker{}  fireWorker{id}  assignWorker{id, job}  setRoutine{routine}  removeRoutine{id}
// Presence
thank{eventRef}  gift{to[], goods, coins, flower}  openGift{id}  note{text, fieldId?, good?}  claimNote{id}  doneNote{id}  removeNote{id}
createGoal{item, target}  photo{caption}  starPhoto{id}  emote{e}  setProfile{tag, colour, keepsake}
// Tutorial
tutorialStep{n}
```
Wall-clock-dependent values (`wall`, `nowWall`) are always supplied **by the host** when it stamps the command (host overwrites the field), so all peers agree.

---

## 29. Testing plan

### 29.1 Unit tests (Vitest)
- `fixed.ts` tables match expected values; `rot()` keeps unit length.
- Field state machine transitions for every op; invalid op rejected.
- Coverage marking: a straight lane marks exactly the expected cells; auto-complete at 97%; perfect flag.
- Lane planner: covers 100% of cells for random field sizes/widths (simulate following lanes without physics).
- Yield formula, price walk bounds, loan interest, upkeep.
- Catch-up: away 5 h → crops +5 days capped to 3; jobs finish; animals stop when food runs out, nothing negative; < 50 ms on a large farm.
- Orders generation scales with level; no duplicate order cards.
- Production recipes consume/produce exact amounts.
- Save: serialize → deserialize → identical hash; migration fixtures v1→vN.
- Reconcile logic: descend / newer / forked cases.
- Presence: replay builder groups events per farmer and fits 20–30 s.

### 29.2 Determinism tests
- Run 20,000 ticks with a scripted command log (bots doing everything) twice → identical hash each 100 ticks.
- Run 10,000 ticks, JSON round-trip state, continue both copies 10,000 more → identical hashes.
- Grep test: fail if `Math.random|Date.now|performance.now|Math.sin|Math.cos|Math.atan2|Math.pow|Math.exp` appear in `src/sim/`.

### 29.3 Balance bot
- A scripted "sensible player" bot (`tests/balance.test.ts`, long, run with `npm run test:balance`) plays N game days choosing best quick jobs; asserts §9.7 milestones within ±40% and that money never stays negative > 3 days.

> **Built (2026-12-13, game v0.40.0):** `tests/balance.test.ts`, opt-in (`npm run test:balance`, skipped in `npm test` and the deploy; `BALANCE_HOURS=150` for the agri-empire row; what-if knobs `BALANCE_PRICE` and `BALANCE_LAND` scale crop and land prices for the run only). The bot acts only through commands, hires drivers for every job, sells at once, ignores orders / daily tasks / deliveries and never borrows, so it is a slightly cautious player; its spending order is written in the file's header. First result with today's numbers (150 h): first sale 6.6 min (+2 325) ✓; first purchase 47 min ✗; own harvester 15.5 h at 85k ✗; worth 250k at 24.8 h ✗; 700k at 43.7 h ✗; 2.67M after 150 h (10M never) ✗; money never negative ✓ — the economy runs about 3–4× slower than §9.7 from the first purchase on. With crop prices × 2 (what-if): 250k at 9.9 h ✓, 700k at 16.8 h ✓, 10M at 149 h ✓, harvester 5.8 h / 69k (just outside), first purchase 6.6 min (too early). No balance change made yet — waiting for a decision.
> **Re-run with the free starter combine (v0.41.0, 150 h):** first sale 8.5 min (+3 101) ✓; first purchase 47.9 min ✗; bigger harvester (Reaper 5, bought at 6 fields) 14.2 h; worth 250k at 18.6 h ✗; 700k at 36.9 h ✗; 3.19M after 150 h (10M never) ✗; money never negative ✓. The harvester row is now shown, not judged, because every farm starts with one. Still about 2–3× slower than §9.7.

### 29.3b Admin page (v0.46.0)
- `admin.html` (+ `src/admin/main.ts`): a second Vite entry, its own ~10 kB bundle plus the shared cloud code (no three.js). Signs in with a farmer name + PIN through the same Firebase Email/Password login, stored under an `admin.` localStorage prefix so the game's login is untouched; it never creates an account.
- Access: the Firestore rules (`firestore.rules`) let a farmer read every farm and every `users/` record only if `admins/<their name>` exists; that document is created by hand in the Firebase console (no write rule allows it).
- Data: `users/<name>` {name, firstSeen, lastSeen, signIns, build} written by the game at each online sign-in and app start (best effort); each farm upload also stores `money`, `fields` (owned), `machines`, `build`, `code` beside the save so the list needs no save downloads. Opening a farm downloads its save for fields, machines, silo and hired jobs.
- Shows: totals (farmers, active today / this week, farms, farms played today, furthest game day), a sortable, searchable farmers table and farms table, green/amber dots for active in the last 15 min / day. Farmers who have not signed in since v0.46 appear through the farms they are on.

### 29.4 Browser tests (Playwright, `tests/e2e/*.cjs`, run against `vite preview`)
- Desktop: new farm → tutorial steps → sell → no console errors.
- iPhone portrait & landscape emulation: tap field, start job, pan, pinch zoom, card swipe, collapse HUD, joystick drive.
- Multiplayer `?local` two tabs: host + guest join, both start jobs, ticks & hashes equal after 60 s; guest leaves and opens mirror solo; reconcile prompt on rejoin with newer guest copy.
- Replay: simulate friend events → reopen → replay card shows lines, Skip works.
- Screenshots at DPR 1 for visual sanity per milestone.

### 29.5 Manual test checklist (real devices)
iPhone Safari (sound unlock, add-to-home-screen, rotate), Android Chrome, desktop browsers; two phones on different networks join via code.

---

## 30. Build, deploy, repository layout

- New repository (created by the owner), e.g. `rooftop-acres`.
- `package.json` scripts: `dev`, `build` (`tsc --noEmit && vite build`), `preview`, `test`, `test:balance`, `e2e`.
- `vite.config.ts`: `base: './'`, target `es2020`, manual chunk none (single small bundle), inline small assets.
- PWA: `public/manifest.webmanifest` (name, short_name, icons generated at build by a small Node script drawing the logo onto PNG via `canvas`-free approach: commit 192/512 PNGs rendered once from the in-game logo renderer using Playwright screenshot script `scripts/make-icons.cjs`), `public/sw.js` (cache versioned by build hash), `index.html` with `apple-mobile-web-app-capable`, theme-color, viewport `width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover`.
- **Deploy:** GitHub Actions workflow identical in spirit to Realm of Clans: on push to `main` → `npm ci` → `npm test` → `npm run build` → publish `dist/` (+ `.nojekyll`) to the `gh-pages` branch (`permissions: contents: write`); repo Settings → Pages → Deploy from branch → `gh-pages` / root.
- README: how to play, controls, where saves live, export/import, dev commands, deploy.

---

## 31. Milestones / build order

Each milestone: code + tests + Playwright check + commit.

| # | Milestone | Contents | "Done" means |
|---|---|---|---|
| M0 | Skeleton | Vite/TS/Vitest, folders, loop, iso camera (pan/zoom touch+mouse), map ground render (grass, roads, river, field outlines), body.touch/portrait detection, PWA basics, deploy workflow | map visible & smooth on phone/PC, deployed |
| M1 | Fields & coverage | Field states, coverage grid, painting visuals, manual "debug paint" | cells paint, states transition |
| M2 | Vehicles & auto-drive | Box-model sprite renderer, Old Rusty + plough/seeder/trailer models, nav graph + A*, lane planner, pure pursuit, jobs (cultivate/plough/sow), job confirm sheet, follow camera | full plough → sow loop on F1 by tap |
| M3 | Growth, harvest, storage, selling | Growth & clock, day/night, contractor harvest + owned harvester, grain streams, silo, Valley Freight quick sell, market screen with prices/history | first-harvest-to-coins loop in < 10 min |
| M4 | Juice & audio pass 1 | Particles, floating numbers, counters, button springs, engine synth, sfx list, ambience, menu theme | every M1–M3 action has §23 feedback |
| M4.5 | 3D renderer (amendment, v0.5) | Whole world drawn in real-time 3D (three.js / WebGL) instead of 2D iso: orbit camera (pan / pinch / 90° turns), sun shadows, sky and day/night lighting, 3D crops that sway and get cut, rounded machines with spinning wheels, animated river, grass, trees; adaptive resolution; sim, HUD, audio and saves unchanged | same game as M4, in 3D; 60 fps target on phones; bundle < 400 KB gz |
| M5 | Drive it yourself + economy (amended v0.6, §1a) | **Manual driving as the main way to play (§1a.2, §7.4a):** in the cab from minute one; phone rotating wheel + pedals + attach/detach/raise/equipment buttons, PC WASD + keys; light physics (momentum, car-like steering, swinging implements, soft collisions, body rock); chase camera; **faster early jobs (2–3 min per starter field)**; hand-driven XP bonus, easier Perfect, driving score on deliveries; hired drivers (auto-drive) from L2–3, Bill as early help; shop, fields buying, loans, upkeep, finance, XP/levels with next-unlock bar, order board, delivery runs/contracts to Mill/Co-op/town; **daily hooks:** 3 daily driving tasks + chest, gentle streak with 1 grace day, reward every 1–2 min, "Coming up" panel, weekly market events | new player drives their first plough, sow and harvest by hand within 10 min, each starter job 2–3 min, on phone and PC; L1→L5 coherent; a 10–15 min daily visit always has something ready and 3 tasks to do |
| M5.9 | Player-driven progression (amendment v0.7, §1b) | Remove every level lock (machines, crops, fields, hired drivers); loan limit from farm value + recent income, 2% seasonal interest; "next goal" pill with pinned goals (machine / field / savings) and "N to go" progress, suggestions from what the farm owns, affordable vs saving-for marks in Shop/Land; daily tasks and orders follow owned machines, crops and farm size; farm milestones as history (small coin / title rewards, no unlocks); XP/level kept as Reputation (scales daily rewards only); starter guide for the first ~10 min; save format v5 + migration | a brand-new farm can buy anything it can pay for; nothing says "Level N"; two farms that buy different things get different tasks, orders and suggestions |
| M6 | Save system | IndexedDB provider, autosave, backups, catch-up, export/import, My Farms screen, migrations scaffold (built: see the M6 note under §19) | close/reopen anytime; offline growth works |
| M7 | Together while apart (amended v0.6, §1a.6) | Profiles, farmers list, "While you were away" summary including friends' actions, friend journal with **hand-offs** (plough → sow → harvest by different friends), **notes on fields**, **shared weekly farm goal** with per-friend contributions, traces tint, nameplates, keepsakes, notice board, gifts, thanks, **optional notifications**, replay player (simulated second farmer via import) | two browsers swapping saves see each other's work, hand-offs and goal contributions — **built** (see §1a.6 notes) |
| M8 | Multiplayer + weekly team jobs (amended v0.6, §1a.7) | Trystero lobby/code, lockstep, state transfer, hashes/resync, mirrors, reconcile prompts, emotes, online presence (lights, avatars); **team jobs** (giant field, big contract, seasonal event) playable only with ≥ 50% of members online (min 2), roles (combine, grain trailer, plough, truck), +10% reward per extra friend, exclusive rewards (rare machines, paint, trophies, big payouts), open for several days, prep by absent friends counts, "plan a farm night" vote + reminder | two to four phones finish a team job together; absent friend's prep is credited; all normal progress still reachable solo — **built** (see §1a.7 notes) |
| M8.5 | Farm in the cloud (Firebase) | Online account from username + PIN (Firebase Email/Password, `<name>@rooftop-acres.farm`, password derived from the PIN); one Firestore document per farm (`farms/<id>`, the save gzipped + base64, ≤ 900 kB) and `codes/<CODE>` → farm; the phone that runs the farm uploads every ≥ 8 s and on leave; opening reconciles device ↔ cloud (newer wins; a fork keeps the further-along copy and backs up the other as `replaced`); a farmer with no copy opens by code from the cloud; live play stays peer-to-peer; rules in `firestore.rules` | **built** — done: REST client `src/net/cloud.ts`, `src/save/cloudsync.ts` (reconcile, fetchByCode, CloudPusher), wiring in `main.ts` (login, boot, join by code, upload), rules file, 10 unit tests; Auth tested for real. Rules published, live round trip passed. **Not built:** cloud status in the 🌐 sheet; optional Google sign-in (needs a popup flow); docs + dashboard |
| M9 | Livestock — optional branch you buy into | Buying a barn/pen opens animals: pens, animal models/animation, feeding/collecting/petting/naming, grass mowing/baling/silage, telehandler, bales | owning a barn opens animal tasks, orders and milestones; a farm that never buys one misses nothing else — **built** (animals only: pens, feeding, products, petting, naming; grass/baling/silage/telehandler/manure deferred, see §11 notes) |
| M10 | Production — optional branches you buy into | Each building is a purchase that opens its chain: mill, bakery, dairy, oil, sugar, spinnery, jam; pallets; auto-sell | any building can be bought first; each adds its own goods, orders and milestones — **built** (six plants, recipes, auto-sell, upgrade; jam, pallets and orders for made goods deferred, see §12 notes) |
| M11 | Workers & routines — optional branch you buy into | Hiring a worker opens routines: hiring, tasks, routines, catch-up integration | a farm that hires can be largely automated; one that doesn't still plays fully by hand and with hired drivers — **built** (see §14 notes) |
| M12 | Big-farm content — optional branches | Big machines, potato / beet / strawberry machines (each opens its crop), farm shop, house tiers, decorations, Farm Book, Valley Legend | every piece is something you buy into, not a stage you reach |

> **M12 step 3 built (v0.17.0):** the Farm Book (`src/data/book.ts`, `src/sim/book.ts`, `src/ui/book.ts`) is a derived collection of ~85 entries that stamp themselves with `{id, day, by}` and pay small coins; the Valley Legend is a five-part checklist that fires the `valley_legend` milestone. Save format v13. The golden 3D sign is still to do.
>
> **M12 step 4 built (v0.18.0):** Farm Shop = `production.shop` flag (60 000 coins, Plants tab); products sell at 1.05× list instead of 0.95×, auto-sell included. No save bump (optional field).
>
> **M12 step 5 built (v0.19.0):** `state.house` (0–3) with tiers in `src/data/house.ts`, command `upgradeHouse`, 3D in `src/render/house3d.ts`; half the spend counts in `farmValue` for the loan limit. Three steps rather than the five tiers sketched in §15.
>
> **M12 step 6 built (v0.20.0):** `state.decor` (ids), 11 decorations with fixed spots in `src/data/decor.ts`, command `buyDecor`, 3D in `src/render/decor3d.ts`; the golden Valley Legend sign (canvas texture with the farmers' names) stands by the gate once `legendDone`. Free placement is not built.
>
> **M13 step 1 built (v0.21.0):** the Farm Album (`src/album/store.ts` IndexedDB `rooftop-acres-album`, `src/ui/album.ts`, `World.photo()`): 480×360 polaroid JPEGs, 80 max (starred kept), 5 manual a day per farmer, auto photo on milestones (≤1 per 2 min), per device and not in the save.
> **M13 step 2 built (v0.28.0):** weekly fun titles (`src/sim/titles.ts`): `presence.wk` keeps each farmer's week (harvest L, sale coins vs base value, perfect fields, fields finished for others, animal care, gifts, spend, and local-time play minutes from `hello` with `tz` for Night Owl / Early Bird); the first `hello` of a new wall week awards last week's titles (one per farmer, greedy in title order; everyone who played gets 🌻 Thanks for farming), stores them in `presence.titles`, logs a journal line and emits `titles`. Shown for one week in the top strip and the Farmers sheet.
> **M13 step 3 built (v0.29.0):** story intro (`src/ui/story.ts`, four CSS/emoji cards, tap or 5 s each, Skip; on new farms and ☰ → About) and Grandpa Ike's guide (`src/ui/guide.ts`): steps tractor → harvest F2 (Bill) → sell → plough F1 → sow F1 → friends (🌐) → end, done from farm stats or UI flags, a speech bubble (moves up while a card is open) with Skip / Show me / ✕, a bouncing arrow over the world spot (camera glides there once per step) or the button (down, up, or sideways for the landscape tab column); per farm and farmer in localStorage; starts on new farms or a farm in its first 10 minutes; off under `?test` unless `&guide`.
> **M13 step 4 built (v0.31.0) — M13 complete:** credits (`src/ui/credits.ts`, from My Farms and ☰ → About): a night sky over a rooftop silhouette with one named, glowing star per farmer (spot hashed from the gamertag, colour from `colourFor`), the roll (title, studio, the farmers, built with, sound, Willowbrook Valley, thanks) scrolls up at 38 px/s (tap: fast), then dawn — moon sets, sun rises, hills and fields slide up — with “From the rooftop to our own fields.”, “A Game by RTE.” and Back. Gamertags only.
| M13 | Album, titles, credits, tutorial/story | Photos, album, weekly titles, story intro, guided tutorial, credits screen | new-player experience polished |
> **M14 step 1 built (v0.32.0):** seasons & weather. `src/sim/weather.ts`: one weather per game day from a hash of farm id + day (no saved state, same on every phone; day 1 always sunny), season odds (spring/summer/autumn: sunny, cloudy, light rain, rain, foggy morning; winter: sunny, cloudy, snow, fog); rain and light rain grow crops ×1.1 (`tickGrowth`, also in catch-up); weather never blocks work. Render (`src/render/seasonlook.ts`): snow builds over the first ~half day of winter and melts on the first day of spring, autumn colours over the first day of autumn, wildflowers fade out in autumn and back in spring; weather blends into the next day over 23:00–01:00, showers wax and wane. Shared shader uniforms: ground (autumn gold, wet = duller + darker, snow cover), trees and bushes (orange/gold/red leaves, snow on upward faces), grass carpet (autumn tint, wet, hidden under snow), flowers (bloom). Sky: overcast greys the dome and fog, weakens the sun and adds a cool grade; fog weather pulls the fog in until late morning; rain/snow shorten the view. `src/render/weather3d.ts`: rain streaks (line segments) and snowflakes (points) in one box around the view target, looped in the vertex shader (one draw call each, no per-frame upload). Ambience: rain hiss + patter, fewer birds, no crickets in rain. HUD: the clock shows the weather icon (🌙 on clear nights); tap it for today's and tomorrow's forecast; a toast greets each new season.
> **M14 step 2 built (v0.33.0):** living music (`src/audio/music.ts`). Each generated piece holds eight layers — pad, bass, plucked arpeggio, electric piano, lead, counter-melody, soft percussion (kick + shaker), winter bells — each into its own gain; a mixer (`mixTarget`) fades them over ~2.5 s whenever the mood changes, without restarting the tune. Mood (`setMusicContext` from `juice.ts`): season (key), time of day (dawn / day / golden hour / night), weather (rain or fog → electric piano instead of plucks, darker pad filter; snow → bells), working (any job running → lead + light beat), driving or riding (fuller beat, +4 bpm), friends online ≥ 2 (a counter-melody a third below on alternate bars). The lead is a flute at dawn and golden hour, a glockenspiel otherwise. Night and rain pick gentler progressions and sparser rhythms and play slower (66–71 bpm at night, −6 in rain). Silent layers spend no voices. A rising jingle in the new key greets each season. Rests between pieces: 8–18 s while busy, 18–43 s idle, 30–60 s at night. Unit tests check the mix for each mood.
| M14 | Music & polish | Generative music system, seasonal visuals (snow, autumn), weather, performance pass, accessibility settings, balance bot tuning | release 1.0 |

---

## 32. Appendices

### A. Level unlock table (summary)

> **Superseded by §1b (v0.7):** nothing unlocks by level any more. The table is kept only as a rough guide to what a farm of that size *typically* buys next.

| Lvl | Unlocks |
|---|---|
| 1 | Wheat, barley, grass, mower, Old Rusty, plough/seeder/trailer, contractor harvest, order board |
| 2 | Oats, Bramble 90, cultivator 4 m, fertiliser spreader, 1 worker |
| 3 | Bramble Reaper 5 harvester, pickup |
| 4 | Canola, round baler, trailer 16k, telehandler, barn upgrade |
| 5 | Ironoak 140, seeder 6 m, cottage, 2 workers |
| 6 | Corn, planter 4 m, plough 5 m, cultivator 7 m, chickens |
| 7 | Sheep, forage wagon, silage bunker |
| 8 | Cows, Ironoak Harvest 7, sunflower, triple mower |
| 9 | Grain mill, Northfjord 220, spreader 24 m, 4 workers |
| 10 | Pigs, bakery, soybean, auger wagon, farmhouse |
| 11 | Dairy, plough 8 m |
| 12 | Potatoes, potato planter/harvester, oil mill, seeder 12 m, planter 9 m, routines, root store |
| 13 | Spinnery, cultivator 12 m |
| 14 | Sugar beet, beet harvester, sugar mill, Colossus, 6 workers |
| 15 | Sunvale Titan 400, big house |
| 16 | Strawberries, jam kitchen |
| 18 | Farm Shop |
| 20 | Manor |
| 21–50 | Decorations every level, building upgrades, prestige towards Valley Legend |

### B. UI strings (examples, `en.ts`)
- `away.title`: "While you were away…"
- `away.earned`: "The farm earned {coins} while you were away"
- `away.slept`: "While the farm slept: {what}"
- `quick.title`: "Quick jobs"
- `job.eta`: "~{time}"
- `job.perfect`: "Perfect Yield ✨"
- `gift.for`: "For {name} 📦"
- `thanks.got`: "{name} thanked you for {what} 🙏"
- `relay`: "{a} finished the {op} {b} started 🤝"
- `save.where`: "Your farm is saved in this browser. Export a backup now and then, or play together so friends keep a copy too."
- `rusty.sell`: "Say goodbye to Old Rusty? 🥲"
- `level.up`: "Level {n}!"

### C. Colour palette
| Use | Hex |
|---|---|
| Grass spring/summer/autumn/winter | #7CC45A / #6DB34B / #A8B44E / #DCE6EA (snow) |
| Dirt light / mid / dark | #C9B07A / #8B5E3C / #6B4329 |
| Road asphalt / line / gravel | #6E6A66 / #F5F0E1 / #B9A98A |
| Water / foam | #5DB7E8 / #E6F6FF |
| Panel / outline / text | #FFF7E6 / #8A6A45 / #3E2F22 |
| Accent green / coin / sky / coral | #5BAA45 / #F2B632 / #7FC8F8 / #F06B5A |
| Farmer colours (CB-safe 12) | #E6194B #3CB44B #FFE119 #4363D8 #F58231 #911EB4 #42D4F4 #F032E6 #BFEF45 #FABED4 #469990 #9A6324 |
| Night grade | #2B3A6B |

### D. Glossary
**Op** — field operation. **Job** — an op in progress with machines. **Coverage** — % of a field's 2 m cells worked. **Host** — device running the authoritative tick sequence. **Mirror** — a full local copy of a shared farm on another farmer's device. **Catch-up** — offline time converted to game progress. **Presence** — all features that show friends' activity without real-time contact. **Quick Jobs** — suggested 1–3 minute tasks.

### E. Out of scope for v1 (ideas for later)
Cloud saves (SaveProvider ready), forestry & sawmill, greenhouses, horses, fishing pond mini-game, seasonal festivals with mini-games, steering assist GPS item, gamepad, translation, real-world-time weather sync, mod support.

---
*End of PRD — Rooftop Acres v1.0 design. "From the rooftop to our own fields."*
