https://darshniak.github.io/RooftopAcres/
# Rooftop Acres

A light, cartoon browser farming game where a group of friends share one farm career for life.
By RTE — Roof Top Entertainment. The full design is in [`Rooftop-Acres-PRD.md`](Rooftop-Acres-PRD.md).

## Play
The game is published with GitHub Pages from the `gh-pages` branch. It runs on phones (portrait and landscape)
and on PC, and can be added to the home screen.

**Controls**
- Phone: drag to look around, pinch to zoom, double-tap to zoom in, tap a field to see it.
- PC: drag or WASD / arrow keys to pan, mouse wheel or + / − to zoom, click a field, Esc to close.
- ⟲ ⟳ rotate the view in 90° steps, ⌖ returns to the farmyard.

## Accounts & farms
On start you log in with a **username + 4-digit PIN** (created on first use, stored on this device). You can run any
number of **farms** (careers) from **My farms**. The creator is the owner and adds friends by their exact username
(☰ → Farmers); only those usernames can open or join that farm. ☰ → My farms switches farm, ☰ → Log out switches user.
Farms are saved in this browser; export a `.farm` backup now and then (☰ → Saves & backups, or 📤 on My farms).

## Status
Milestone **M0 (skeleton)**: the Willowbrook Valley map (26 fields, roads, river, farmyard, co-op, mill, town),
iso camera with pan / zoom / rotate, HUD shell, PWA install and offline cache, deploy workflow,
login + careers + farm members, autosave of every career in the browser (IndexedDB).

Milestones **M1 + M2 (fields, machines & auto-drive)**: tap an owned field → Plough / Cultivate / Sow → a confirm
sheet shows the machines, time and cost → **Go!** Old Rusty hitches the right tool in the farmyard, drives the roads
(over the bridge), works the field in lanes with headland turns, paints the soil as it goes, then parks at the
field gate. Job chips (top-left) show progress — tap to follow, ✕ to stop. Tap a tractor to see it. ✨ Perfect
coverage is tracked per field.

Milestone **M3 (growth, harvest, storage, selling)**: sown crops grow through sprouts → leafy → ripe (wheat takes
3 game days ≈ 36 real minutes; your starter wheat on Field 2 is almost ripe). Tap a ripe field → **Hire Bill**
(Bill's Harvest Co. keeps 25% of the crop) or use your own harvester: the combine cuts the field, drives to the
farmyard silo when its tank is full and pours the grain in. The **Market** tab shows stock, today's price, trend and a
24-day chart; **Sell** loads a Valley Freight truck that drives to town and pays 95% on arrival. Day/night lighting,
headlights, farm XP and levels. First harvest → coins takes about 7½ minutes.

Milestone **M4 (juice & audio, pass 1)**: dust, chaff, seed and exhaust particles, gulls following the plough,
wind waves over ripe crops, sparkles when crops sprout or ripen, floating "+XP" and harvest numbers, a rolling coin
counter with coins flying into the wallet, a golden level-up burst, springy buttons with a tick and haptic. All
sound is synthesised in the browser: engine loops (Old Rusty coughs and backfires) with implement layers, ~30
effects, wind/birds/crickets/owl ambience and a generative seasonal soundtrack plus a menu theme. Levels and
"reduce motion" live in ☰ → ⚙️ Sound & settings.

Milestone **M4.5 (3D)**: the whole valley is now drawn in real-time 3D with three.js — orbit camera, soft sun
shadows, a sky that runs through golden hour to a starry night with lit windows and headlights, wheat that sways
in the wind and is cut row by row under the harvester, rounded machines with spinning wheels and a swinging grain
pipe, an animated river, meadow grass, flowers and trees. Resolution adapts to hold the frame rate; add `?fps` to
the URL to see frame rate and draw calls. Game rules, HUD, sound and saves are unchanged.

Milestone **M5 (drive it yourself + economy)**: driving is now the main way to play. Tap a tractor or harvester,
then 🎮 Drive: a chase camera follows you, and on a phone you turn a round steering wheel and press gas/brake
pedals (on PC: WASD/arrows, Q hitch, E raise/lower, R equipment on/off, T seed, L load, G deliver, F exit).
Light physics — momentum, turning circles, bumping into trees, fences and sheds. Hitch tools, lower them, switch
them on and work the field yourself: starter jobs take 2–3 minutes, hand-driven work earns +25% XP and Perfect is
easier. Hired drivers (the old auto-work) are there from the start and charge a wage.
Also new: 🛒 Shop (tractors, tools, harvesters, trailers; sell back), 🗺️ Land (buy fields), 🏦 Finance (tap your
coins: loan, upkeep, 12-day chart, money in/out), Level sheet with what each level unlocks, 📋 Orders — load a
trailer at the silo and drive it to the Mill, Co-op or town (smooth trips earn ⭐⭐⭐ and a tip), and the 🏠 Farm
tab with 3 daily tasks, a daily chest, a gentle streak (one grace day), a weekly market event and "Coming up".

**M5.1A polish**: cruise control (🎛 button or `X`) holds your speed so you can just steer, an 👁 button hides the
farm HUD on phones (or the on-screen wheel and pedals on a laptop, also `H`), new game-style controls (leather
steering wheel, metal pedals, round buttons, a speed gauge), more detailed machines (treaded tyres, rims, mudguards,
beacons, mirrors, a spinning header reel) with a proper model for every tool and trailer, and a lighter driving
camera (less grass and fewer crop layers drawn up close) for a steadier frame rate.
M5 fix: every tractor (Old Rusty included) now has its full set of mudguards on both sides — the left-side
guards were missing from the model; Rusty's age shows only in its rust patches.
M5 fix: fields change in small 1 m patches with soft edges instead of 2 m blocks while you plough, sow or
harvest, and a combine now clears the crop right at its header (before, the crop vanished only after the middle of
the machine had passed over it). Saves move to format v6; jobs in progress keep their painted area.

Milestone **M5.5 (real physics + fast tests)**:
- **Real hand-driving physics**: machines have real mass, engine power and tyre grip. A full trailer is slow to get
  going and takes longer to stop (farm trailer brakes are weak, so the load pushes you on), a lowered plough pulls
  hard (more horsepower helps), and loose ploughed soil drags more than the road.
- **Grip and collisions**: the tractor runs wide when you turn too fast for the ground. Crashes bounce back, grazes
  scrape and slide along walls, and only the head-on part of a hit counts as a delivery bump.
- **Trailers** jackknife when reversing on full lock, up to an ~80° drawbar stop.
- **Suspension** on every machine: the body rides the ground's bumps on springs (barely on the road, clearly on
  ploughed soil), nods when you brake, leans in turns and jolts on a crash.
- **Cruise control fix**: it used to settle about 2 km/h below the set speed; now it holds it.
- **Gear button (v0.25.0)**: a ⬆F / R lever above the cruise button (or the `V` key) switches the pedals between forward and reverse. In R the gas pedal drives backwards and the brake only brakes; there is no cruise in reverse. Keyboard S/space still brake then reverse.
- **One tractor, two farmers (v0.26.0)**: the first time two farmers are online together and the farm owns only one tractor, a second Old Rusty rolls into the yard (once per farm, `state.helper`). And a friend can **ride along**: tap a tractor someone is driving → 🧑‍🤝‍🧑 Ride along; the passenger raises/lowers and switches the tool while the driver steers (`ride`/`unride` commands, `vehicle.rider`). The ride ends when the driver hops out or the passenger goes offline.
- **Default driving camera (v0.26.1)**: hand driving (and riding along) now starts in the normal top-down view that follows the machine; the 🎥 button switches to the chase view.
- **Vehicle-first driving (v0.27.0)**: tap a tractor → **🔗 Hitch** lists the free tools it can pull; tap a tool → **🔗 Hitch to a tractor**. The tractor drives itself there (leaving its old tool at home) and hitches it (`fetchTool`, `vehicle.errand`). A machine a hired driver is using shows **🎮 Take it manual**; in the cab (on a field with a tool) or on the card of a paused machine, **🧑‍🌾 Auto / Resume auto** hands it back to a hired driver who carries on from where you are, keeping the work done (`autoDrive`). Tapping a field still sends a hired driver (auto only). Fix: the field planner no longer picks a tractor — or its tool — that someone is driving by hand or that is on an errand.
- **Weekly fun titles (v0.28.0, M13 step 2)**: every Monday the journal hands out last week's playful titles — 🌾 Harvest Hero, 🤝 Helping Hand, ✨ Tidy Farmer, 🧙 Market Wizard, 🐄 Cow Whisperer, 🎁 Gift Giver, 🦉 Night Owl, 🐦 Early Bird, 💸 Big Spender — one per farmer, never a ranking; everyone who played gets 🌻 Thanks for farming. The title shows by your name for a week (`src/sim/titles.ts`).
- **One sheet for the farm's people (v0.28.1)**: the 🌐 button now opens **Farmers & playing together** — the farmer list (online dots, titles, keepsakes, when they last played, 🎥 follow, owner's Add / Remove), the farm's online code or the *Put the farm online* button, and your porch keepsake. ☰ → Farmers opens the same sheet.
- **iPhone home-screen fix (v0.28.2)**: added to the home screen, iOS reports the screen one status bar short, which left an empty green strip under the tab bar. `src/viewport.ts` detects only that case (an iOS home-screen app whose height is a status bar short of the screen) and sizes the canvas and HUD to the real screen; browsers, Android and desktop are unchanged.
- **Story + Grandpa Ike (v0.29.0, M13 step 3)**: a new farm opens with a short four-card story (skippable), then Grandpa Ike, the neighbour, guides the first steps in a speech bubble with a bouncing arrow: tap Old Rusty, harvest Field 2 with Bill, sell, plough and sow Field 1, add friends under 🌐. Every step can be skipped; ✕ hides him; ☰ → Help brings him back and ☰ → About replays the story (`src/ui/story.ts`, `src/ui/guide.ts`).
- **The grandpa's name (v0.29.1)**: the neighbour who guides you (and orders at the Co-op) is **Manubapa**, **Nathubapa** or **Bhimubapa** — picked from the farm's id, so it stays the same on a farm and every friend meets the same grandpa (`src/data/grandpa.ts`).
- **Fresh start (v0.29.2)**: ⚙️ Settings → 🧹 **Clear cache & restart** saves the farm, then clears the game's offline cache, service worker, cookies and session data and restarts it on the newest version — the page reloads itself, so it works in the home-screen app with no refresh button. Farms stay. **Erase everything on this phone…** (two taps) also wipes local farms, profiles, photos and settings; online farms come back when you sign in (`src/fresh.ts`).
- **Home-screen app, again (v0.29.3)**: the empty strip under the tab bar came back on an iPhone where iOS reported the right height but still ended the full-screen layers short. The home-screen app now always sizes them to the real screen, and checks again after loading and on coming back to the app (`src/viewport.ts`).
- **Hide the HUD (v0.30.0)**: a 👁 button on top of the camera buttons hides every button and bar for a clear view of the farm — only the farmers online stay at the top left, with the eye to bring it back. In the cab the eye does the same, and the driving controls stay. Remembered on this device (`src/ui/hudhide.ts`).
- **Smaller cab buttons on phones (v0.30.1)**: the steering wheel, gas and brake pedals and the F/R gear stay big; the tool buttons (Auto, Load, Deliver, seed, On/Off, Lower, Hitch), Cruise and the top-row Exit / eye / camera are smaller, so the phone shows more of the field.
- **Credits (v0.31.0, M13 step 4 — M13 done)**: 🌟 Credits on My Farms and in ☰ → About: every farmer becomes a named star over the old rooftop, the credits roll (tap to speed up), then dawn breaks over the farm — “From the rooftop to our own fields.” (`src/ui/credits.ts`).
- **Seasons & weather (v0.32.0, M14 step 1)**: every day has its weather — sunny, cloudy, light rain, rain, a foggy morning, or snow in winter — the same for everyone on the farm. Rain falls (with its sound) and grows crops 10% faster; fog rolls in at dawn; leaves turn gold and red in autumn, snow covers the valley in winter and melts in spring. The clock shows the weather; tap it for tomorrow's forecast (`src/sim/weather.ts`, `src/render/seasonlook.ts`, `src/render/weather3d.ts`).
- **Tighter tractor turns (v0.32.1)**: tractors turn on a circle about 25% smaller (Old Rusty 5.7 m → 4.2 m at full lock), by hand and for hired drivers alike; combines and the utility truck are unchanged (`turnRadius` in `src/data/machines.ts`).
- **Living music (v0.33.0, M14 step 2)**: the music now follows the farm as you play — a gentle beat and melody come in while machines work or you drive, rain brings a soft electric piano, nights slow down to pads and the odd note, winter rings little bells, dawn and dusk play a flute, and when friends are online a second melody answers the first. A short jingle greets every new season. Changes fade in over a few seconds without restarting the tune (`src/audio/music.ts`).
- **Natural reversing (v0.33.1)**: a hand-driven machine now turns about the axle that does not steer — a tractor about its rear axle, a combine about its front axle — instead of its middle. Backing up, the tail goes where the rear wheels point and the nose swings wide, like the real thing; going forward, the nose leads the turn (`pivotOffset` in `src/data/machines.ts`).
- **Detailed tractors (v0.33.2)**: every tractor now has a three-point linkage, PTO shaft and guard, drawbar, hydraulic couplers with hoses, tail and indicator lights, mudflaps, number plate, fuel tank, toolbox, hood vents and exhaust rain caps; closed cabs show a seat, steering wheel, dashboard gauges, wipers, door handle, grab rail and rear work lights through clearer glass. Rusty gets rust patches, a dent, an oil can and a rag. The small parts sit in one extra mesh per machine that casts no shadow and is hidden beyond 150 m, so a far-off tractor costs the same as before (`tractorDetail` in `src/render/models.ts`, `near()` in `src/render/vehicles3d.ts`).
- **Realistic tractors (v0.34.0)**: the modern tractors are rebuilt along real-world lines: a long bonnet sloping to a nose with set-in headlights and a dark grille, black chassis and lower cab, a front weight frame, a big tinted-glass cab on thin black pillars with a visor roof and a row of work lights, mirrors on long arms, the exhaust running up the cab pillar, steps and a fuel tank. Bodywork is smooth extruded panels with rounded edges (new `ext` part in `src/render/models.ts`), mudguards are one smooth curve instead of box segments, and every machine's tyres have rounded shoulders, deep staggered lugs, dished rims and wheel nuts. Paint is glossier, black parts satin, glass dark and reflective; the shop turntable now has reflections too. Old Rusty keeps its vintage open cab. Colours and names are the game's own, no real brands. About 3% more triangles in a full farm frame.
- **Satisfying engines (v0.35.0)**: the engine sound is rebuilt the way truck-sim engines work. Instead of a buzzing oscillator, each engine is baked from real firing pulses: every cylinder's thump rings the exhaust, with small differences between cylinders, looped at a low and a high rpm, on load and off load, and crossfaded by revs and load like recorded engine samples (`bakeCycle` in `src/audio/engines.ts`). The revs climb through five virtual gears and dip on each change, sag when you coast, and sit at PTO speed while working. Turbo spool and whistle rise with boost, the turbo goes *pssh* when you lift off, big machines hiss their air brakes when they stop, and there's a starter and a run-down. The machine you drive sounds fuller and closer. Old Rusty is a lumpy two-cylinder thumper, the small tractors four cylinders, the big ones and combines six.
- **Open-air Rusty (v0.35.1)**: Old Rusty loses its roof, posts and mirrors: a fully open platform with the sky overhead, like the old ones.
- **Walk around (v0.36.0, step 1 of the farmer on foot)**: your own little farmer, in your colour, with a joystick (bottom left; WASD / arrows on a keyboard, Shift to walk), Jump (Space) and a **Get in** button that appears when you stand by a machine (F). Animated by hand for fun rather than realism: a bouncy hop on every step with squash and stretch, loose floppy arms, a lean into speed and turns, a wobble when you stop, and when idle a breathing bob, a look round and a big stretch. Footsteps, dust puffs; the camera follows the farmer like a tractor. Leaving a cab hops you down beside the machine. Tapping the farm and the Drive button work exactly as before. **Reversible**: it all lives in `src/walk` (plus small hooks in main.ts and world.ts), Settings → *Walk around* switches it off, and this release is one commit on top of v0.35.1 (`40bb163`), so `git revert` takes it out. One farmer is 3,346 triangles in 6 meshes. Next: friends' farmers in co-op.
- **Walk camera keeps your zoom (v0.36.1)**: the walking camera comes back at the distance you last zoomed it to — after dragging the map, after a drive, and the next time you play — instead of jumping back to the default.
- **Same camera on foot (v0.36.2)**: no separate walking camera any more — the view follows your farmer exactly as it follows a tractor, keeping the angle, rotation and zoom you set.
- **Ploughs are dragged, not driven (v0.36.3)**: a plough or cultivator takes no engine power, so lowering one while standing still no longer raises the revs or makes any sound, and it throws no dust. Dragged through the soil it loads the engine (full load, the revs sag a touch) and you hear the earth: a deep rumble of soil turning over, the hiss of steel cutting through it, clods crumbling off faster the quicker you go, and now and then a stone ringing off the steel. Powered tools (seeder, mower, baler…) still hold working revs.
- **Louder engines, own sliders (v0.36.4)**: engines are about twice as loud; the Engines slider now sets only the engine itself (revs, turbo, air brakes), while plough, cultivator, sower, harvester and grain sounds follow the Effects slider.
- **Quieter plough (v0.36.5)**: the soil sound of a plough or cultivator is much softer and sits under the engine; dragging no longer makes the engine itself growl louder, so the Engines slider no longer seems to control the plough.
- **Friends on foot, wooden-doll bumps (v0.37.0)**: in co-op you see your friends' farmers walking, running and jumping, with their name above them (sent straight between phones about ten times a second, outside the farm sim). Run into a friend hard and you both fly apart like wooden dolls — head, arms, legs and body bouncing with a clonk — then click back together a second later where you landed, and you can move again. Friends are solid, each farmer starts at their own spot by the house, and emotes show above a farmer on foot.
- **Run over, fall apart (v0.37.1)**: any machine driving into a farmer faster than a brisk walk (yours in co-op, a friend's or a hired worker's) knocks them apart and flings the bits along its way — the faster, the higher. A machine creeping or reversing away doesn't, and a farmer a machine has rolled onto can always step out.
- **Machines are solid boxes (v0.37.2)**: on foot, every machine is a box fitted round its whole model — nose weights to tail, mirror to mirror, a harvester's header included — instead of circles down its middle. A machine knocks you apart the moment its bonnet touches you, you can't walk into its nose, and Get in shows up near any side of it.
- **Crashes: machines fall apart (v0.38.0)**: drive a tractor, harvester or truck into another machine faster than 4.5 m/s and the one whose front did the hitting falls to bits (head to head: both; backing into something: the one backing). Its parts are labelled by one set of rules for every model — roof, glass cab with the seat, bonnet, left and right mudguards and mirrors, exhaust, front weights, rear linkage, every wheel — and they fly, bounce, roll and clonk, then lie where they land (the same on every phone in co-op). The driver hops out; walk up to the bits and tap 🔧 Repair and everything flies back together. Until then it can't be driven or given a job. With walking switched off it puts itself back together after a few seconds. Load and fuel are untouched.
- **The rammed one breaks (v0.38.1)**: a machine's front is its battering ram — the machine a front hits falls apart, not the one doing the ramming (which keeps driving). Head to head, both. A back into a side, the one driven into. "You smashed it to bits" tells you when it was you.
- **Play here instead of the other window (v0.38.2)**: opening a farm that is already open in another window of yours now offers “Close the other window and play here”. The old window saves (locally and to the cloud), steps aside with a “Playing in another window” card, and this window opens the farm with everything up to date.
- **Idle farmers leave (v0.38.3)**: on an online farm, 5 minutes without a touch, click or key saves your farm and takes you off the session, so friends or another window can carry on. A “You were idle” card has a “Back to the farm” button to rejoin.
- **Gearbox and engine blow-outs (v0.39.0)**: the cab has four gears — **D** and **R** drive as before, **N** (neutral) only revs the engine, **L** (low) is slow and strong for the plough and cultivator. Drag a lowered plough or cultivator through a field in D and the engine lugs: it shudders, knocks and smokes black, and after 5 seconds it blows out of the bonnet. The driver is thrown out coughing, and the small engine (the same one for every machine) lies smoking in the grass until a farmer walks up and taps **🔧 Fix engine**. Keys: V flips D/R, 1–4 pick D N R L.
- **Toy cough (v0.39.1)**: the farmer's cough after an engine blow-out is now a proper cough — bursts of breath through a little voice, pitched up for the tiny toy farmer: two quick barks, a big one with a hu-hu-hu rattle, and a squeaky wheeze back in.
- **Low gear speeds (v0.39.2)**: in L the plough now slows you down, as it should — about 20 km/h with the plough up and 16–18 km/h with it down (Old Rusty; bigger tractors a little faster). Before, lowering it let L run faster.
- **Instant crashes in co-op (v0.39.3)**: a friend who drives into a machine now sees it fall apart (with the bang and the buzz) the moment they hit it, instead of waiting for the host to confirm. Their phone applies the same who-breaks rule the farm does; when the host's confirmation arrives the bits carry on flying rather than starting again, and they land the same way on every phone.
- **No ghost drivers (v0.39.4)**: a friend whose phone goes quiet (locked, app in the background, connection lost without a goodbye) is let go after 15 seconds — their machine is unlocked, their name tag disappears and they leave the online list; when the phone wakes they rejoin on their own. A friend who takes over running the farm also frees the old host's cab straight away.
- **Steady over long distances (v0.39.5)**: on a far or flaky link, a lost tick no longer leaves a friend stuck on “Waiting for …” (their phone asks for it again, then for a fresh copy of the farm); a lost action is resent and done once only; failed sends are retried. A stuck friend no longer holds a cab.
- **Who's online, right (v0.39.6)**: the farmers strip (top left) on the phone running the farm now lights up friends as soon as the farm counts them online, instead of showing only “You”.
- **One farm, one copy (v0.39.7)**: a friend who joins sees the cabs really taken (they used to look free on their phone); the farm check now covers who sits in which cab, broken machines and who's online, so a difference is healed within seconds; phones on different versions aren't let onto one farm (the older one gets an **Update now** button) and a refresh always loads the newest version; two phones that both ended up running the farm find each other within seconds; the host asks about a joining friend's newer copy only once.
- **Hand over on leaving (v0.39.8)**: the phone running a live farm hands it to the friends there the moment it leaves the app (iPhones stop the page at once, so it used to take 10 s); a friend takes over in under half a second, and the phone rejoins as a guest when it comes back.
- **No stuck name tags (v0.39.9)**: a farm saved while someone was driving no longer opens with their name stuck over the machine (the seat was emptied but the tag stayed); farms that already have a stuck tag are cleaned up when opened.
- **No stuck name tags, really (v0.39.10)**: a machine shows a name only while someone drives it or a hired job / fetch run they started is going; a stuck name on a tractor left halfway through a hand job (paused) is cleaned up too.
- **Typing in sheets (v0.39.11)**: a sheet no longer redraws while you type in it, so the phone keyboard stays open (adding a farmer took one letter at a time); it catches up as soon as you leave the box.
- **Grandpa on top (v0.39.12)**: the guide's card (and every sheet and button of the game screen) shows above the walking joystick and Jump button, not under them.
- **Shared farms are live farms (v0.40.0)**: adding a farmer puts the farm online at once, and a farm with friends on it always opens live (from the farms list too — no code needed), with a code every phone works out the same; whoever joins with the code becomes one of the farm's farmers automatically.
- **Grain volume, like the big farm sims (v0.41.0)**: every tank, trailer and hopper holds so much, with fill bars on the drive screen, the machine card and over the machine. A full combine stops cutting; tap **Unload** and its pipe pours into a trailer alongside (keep harvesting while it does) or into the silo — no more automatic silo unloading. Trailers **Tip** into the silo, or go off to sell. Seeders, planters and fertiliser spreaders run empty and are topped up with **Fill** at the silo (seed is free there, fertiliser 8 coins a litre). Fertilising is now a real job (+30% grain), and each field's grain is shown while it grows. Loaded trailers drag on the tractor; the combine carries its own. Every farm now owns an old 3 500 L combine from day one (old saves get one too); Bill is still for hire.
- **Mud holes and towing (v0.42.0)**: a few fixed mud holes beside the fields (more on wet days). Crawl into one with a heavy load and the tractor sinks, wheels spinning and throwing mud, and it is stuck for good until another machine ties a rope on and pulls it out (Low gear helps). Or call a neighbour for 2 500. Hired drivers never get stuck.
- **Silo view and grain picker (v0.43.0)**: tap the farm silo to see every grain in it in litres, plus what's still in combines and trailers. Tap a grain to sell it. Loading a trailer at the silo asks which grain when there's more than one.
- **Fix (v0.43.1)**: a plough unhitched in the middle of a hand-driven job can be hitched back on by the same tractor (before, the Hitch button stayed grey).
- **Fields patch by patch (v0.44.0)**: no more one-job fields. Every square metre keeps its own state, FS19-style: plough part of a field, sow that part, and only that part grows (each sowing on its own clock); the combine cuts only what's ripe. The field card now just shows the field's parts and crops — work it from the machines, or tap 🧑‍🌾 Auto in the cab to hire a driver for the rest. Save format 15; the old job-based version is kept on branch `claude/backup-job-fields-v0.43.1`.
- **Fertiliser you can see (v0.45.0)**: fertilised ground is darker and dotted with pale pellets; a fertilised crop grows taller, denser and deeper green, and ripens a richer gold. The field card says how much of the field is fertilised, how many litres it adds (and what that's worth), what spreading the rest would add and cost, and the last harvest says how much came from fertiliser. It is +30% grain — about 5× what it costs on wheat.
- **Quieter world (v0.45.1)**: fill bars no longer float over every machine — only over the one you're driving and what it tows. Every machine's card still shows its grain / seed / fertiliser bar.
- **Admin page (v0.46.0)**: `admin.html` (linked from the progress dashboard) — a separate page, not part of the game, listing every farmer (last active, sign-ins, first seen, version, their farms) and every farm in the cloud (code, owner, farmers, game day, money, fields, machines, last saved and by whom); tap a farm to see its fields, machines and silo. Its own login (name + PIN) never signs the game out; only farmers with a document in `admins/` can read anything (Firestore rules). Sign-ins are recorded in `users/<name>`; each upload adds a few numbers beside the save.
- **Long days, short nights (v0.47.0)**: the day is still 24 game hours, but the sun now rises at 04:15 and sets at 21:15, and it is properly dark only ~20% of the day (≈ 22:30 → 03:15). No more sudden switch to night: full light until ~19:00, a golden evening, then about an hour and a half of dusk fading into dark (and the same at dawn). Crickets, night music and the 🌙 icon follow the same hours.
- **People in the machines (v0.48.0)**: whoever is driving now sits in the seat — you and friends in your own colours, hired hands, Bill's crew and the freight drivers in plain olive overalls. They sit with knees up and hands on the wheel, turn the wheel with the steering, sway in the turns, look into them and ride every bump; a friend riding along sits beside you (standing on Old Rusty's platform). New drivers climb in from the door side, and hired hands climb out when the job is done.
- **Drivers seen from the normal view (v0.48.1)**: the people in the machines were only drawn when zoomed in close (within 80 m); they now show at every normal zoom and hide only when zoomed right out.
- **Straight-line assist (v0.49.0)**: ploughing, sowing, spreading or harvesting by hand, let go of the wheel when you're roughly lined up with the field and it holds a perfectly straight row, spaced like the hired drivers' rows, with a faint guide line on the soil. Turn the wheel to take over for your turn at the end of the row; let go on the next row and it picks it up again. Switch it with the 📏 Straight button beside Cruise (key Z) or in ⚙️ Settings → Steering.
- **GPS-style guide line (v0.49.1)**: the straight-line assist's guide is now a thin green dotted line reaching about 12 m ahead of the tractor's nose, like a tractor's GPS screen, instead of a pale band across the whole field.
- **Guide line back to the plain one (v0.49.2)**: the dotted line was redrawn around the tractor every frame, so the dashes crawled instead of staying on the ground; the assist's guide is the plain faint line along the whole row again.
- **Invite link (v0.49.3)**: 🌐 Farmers → Share now sends a link with the farm code (…/RooftopAcres/?join=CODE). Tapping it opens the game on 🤝 Join a friend with the code already filled in (after signing in if needed), instead of going back into your last farm.
- **Join by code, nobody online needed (v0.49.4)**: typing a farm code (or opening an invite link) now puts you on that farm straight from the online save, even when none of its farmers is playing — the code is the invitation. Saves only ever add farmers to the online list, so someone who joined while you were away stays on, and the farm picks them up ("🤝 X joined the farm with its code") within a minute of being open; the owner's Remove also takes them off online. Codes can be looked up but no longer listed. Needs the new `firestore.rules` published in the Firebase console.
- **No more endless "Waiting for…" (v0.49.5)**: a friend's phone that the host had quietly let go (a blip on the line) kept waiting for ticks forever. Now the host tells it, and it says hello again and plays on; a phone stuck for 12 s asks to join afresh, and after 30 s finds whoever runs the farm (or runs it itself).
- **Never wedged (v0.49.6)**: a machine that ended up overlapping another machine or scenery (a hand-over, a laggy friend's position, something parked on it) could not move forwards or backwards — every move counted as a crash, so it just shook in place. Now it drives out through whatever it is stuck in.
- **"New version ready" (v0.49.7)**: every build publishes `version.json`; the game checks it a few seconds after starting, every 5 minutes, and whenever the app comes back to the front. When there is a newer version a card offers **Update now** (saves the farm, online too, then restarts on the new version) or **Later** (asks again in 30 minutes).
- **The uncle on the porch (v0.49.8)**: an Easter egg — an uncle in a white shirt and grey trousers sits on the farmhouse step. Walk (or drive) up to him and he turns to you and talks, hands going, with what he says in a speech bubble (in Gujarati), one line after another while you stay. Looks only: not part of the farm's state.
- **Porch lamp (v0.49.9)**: a small bulb on a bracket over the farmhouse door. It comes on at dusk, glows warm and lights the porch and the yard in front of it, so the uncle on the step can be seen at night.
- **The uncle gets up (v0.49.10)**: for "ભાઈ તું જા ની અહીંયા થી" and "હા તો મારની પણ" he stands up, turns to face you and shouts — leaning in, finger pointing, fist shaking, stamping — in a red, shaking shout bubble. He stays on his feet while you're there and sits back down on the step once you've gone.
- **Up close with the uncle (v0.49.11)**: walk (or drive) up to the uncle and, whatever your zoom, the camera swings smoothly all the way in (max zoom) so you see him and his bubble up close. It happens each time you come up to him; zoom back out any time.
- **Farm chat (v0.50.0)**: while the farm is online, a 💬 button sits next to the emotes. Type a line and everyone on the farm sees it; new lines pop up with a red badge on the button when the chat is closed. Someone who joins later sees the last 40 lines, and each phone keeps the farm's last 100 lines for next time. The farm stamps who said what, so nobody can speak as someone else. Live only: chat doesn't reach friends who are offline (notes still do).
- **Walkie-talkie (v0.51.0)**: while the farm is online, hold the round 📻 button (or V on a keyboard) to talk; let go to stop. Friends hear you with a radio chirp at the start and end, and a red “📻 name” pill shows who's talking. Audio goes straight from phone to phone and only while the button is held (at most 45 s per press). The mic is released after 90 s of not talking, or when the app goes to the background. The phone asks for mic permission on the first press. Mute it from the 💬 chat sheet. Like the farm's own connection, it uses no relay server, so a very strict network may not carry it.
- **Walkie-talkie mic on iPhone (v0.51.1)**: when the mic won't start, the game tries again with plain settings, then once more with the game's own sound paused for a moment (iPhones can refuse the mic while their audio is busy). If it still fails, the message now gives the real reason (blocked, busy, no mic, or the browser's own error) instead of always saying “No microphone found”.
- **Walkie-talkie works on iPhone (v0.51.2)**: the iPhone refused the mic with “AudioSession category is not compatible with audio capture”. The game plays its sound as media (so the silent switch doesn't mute it), which can't record. It now switches the iPhone's audio session to play-and-record while the mic is open, and back to media when the mic is let go.
- **Walkie-talkie sound (v0.51.3)**: voices now sound like a real radio: no bass or treble, a honky middle, a little crunch, a soft hiss while someone talks, and a squelch “kshh” at the end. It also sends far less: about 12 kbps narrowband in 60 ms packets (about 15 a second instead of 50), with nothing sent in pauses. In the two-tab test the same 2.5 s went from 6.6 KB to 1.3 KB.
- **Fleet tab (v0.52.0)**: a new 🚜 Fleet tab lists every machine on the farm (tractors, harvesters, tools, trailers) with where it is (field, farmyard, out on the road), what it's doing (parked, who's driving it, hitched to which tractor, hired driver at work, stuck in mud) and how far it is from you. 📍 flies the camera to it. 🧭 Guide puts an orange arrow beside your farmer (or your cab) pointing the way, with the distance, plus a bouncing marker over the machine. When the machine is off screen and you're only looking at the map, an arrow at the edge of the screen points to it. The guide ends with “📍 Here's …!” when you reach it, get in, or hitch it.
- **Guide compass on the HUD (v0.52.1)**: the guide arrow no longer hovers in the world next to your farmer (it was jumpy). It's now a compass card on the HUD, under the avatars on the left: an orange dial whose arrow turns smoothly toward the machine, the machine's name, the distance, and ✕ to stop. While driving it moves clear of the controls: a compact dial and distance under the Exit button in portrait, bottom centre between the wheel and the pedals in landscape. The bouncing marker over the machine stays.
- **Arrange the driving controls (v0.53.0)**: tap ✥ in the cab (or ⚙️ Settings → Arrange driving controls) to drag the steering wheel, pedals, gearbox, cruise, straight-line, tool buttons and speedometer anywhere, and pinch or slide to make each 50–180 % size. Saved on this device, one layout for upright and one for sideways; controls stay on screen, and Reset / Reset all put them back.
- **Layout button label (v0.53.1)**: the ✥ button in the cab now says “Layout” (top left, beside Exit), and the first time in a cab on a phone a tip points to it.
- **No frame round the fields (v0.53.2)**: the darker 3 m grass strip painted round every field is gone, and the meadow grass now grows right up to the field edge.
- **Graphics quality ladder (v0.54.0, M14 performance pass part 1)**: when a phone can't keep 60 fps the game first draws fewer grass tufts and lighter shadows, and only then lowers the sharpness (six steps), and climbs back when frames are on time again (waiting longer before retrying a step that proved too much). ⚙️ Settings → ✨ Graphics: ⚖️ Auto (smooth), 💎 Best (always full detail) or 🔋 Battery (30 fps, lighter); 📈 Show frame rate puts the fps, step and sharpness on screen. The phone remembers its step for next time.
- **Weather you can see (v0.55.0, M14 performance pass part 2)**: soft cloud shadows drift across the fields, grass, trees and roads on sunny days (none under a grey sky, in fog or at night) · the wind follows the weather: crops, grass and trees lean and sway harder on grey days and in rain · in rain, puddles mirror the grey sky on yards, tracks, roads and bare soil, roads darken with a wet sheen, and drops ring out on the river and ponds · at night working machines' lamps glow with a soft halo. All of it is cheap; the lightest quality steps drop cloud shadows and lamp halos first.
- **Premium look (v0.56.0)**: optional screen effects, each with its own switch in ⚙️ Settings → 🎬 Premium look: 🌑 soft shading where things meet (the foot of walls, under machines), ✨ glow on lamps, windows and sunsets, 🎞️ cinematic colour (a touch more colour and contrast, cool shadows, warm light, soft vignette) and 🔍 miniature tilt-shift blur (off by default). On ⚖️ Auto they rest while the phone needs the speed (soft shading only on the finest step); 🔋 Battery turns them off; with all of them off the game draws exactly as before.
- **Cinematic colour choices (v0.57.0)**: Settings → 🎬 Premium look → 🎞️ Cinematic colour now offers seven looks — 🌿 Natural, 🌅 Golden, ❄️ Crisp, 🎞️ Film, 🍭 Vivid, 🌸 Pastel and 🖤 Black & white — or ⬜ Off. Each look sets saturation, contrast, shadow/highlight tints, a faded-black lift and a vignette in the final post pass (`src/render/grades.ts`); picking one costs nothing extra.
- **Clouds below the camera (v0.58.0)**: zoomed right out, the camera rises above a thin layer of fair-weather cloud — a few soft puffs in two layers that drift with the wind between you and the farm. They come from the same pattern as the cloud shadows, so each puff floats above its own shadow; white by day, grey under a dull sky, faint at night (`src/render/clouds3d.ts`). They fade out as you zoom in, are off in the drive view and on the lightest quality step.
- **Accessibility settings (v0.59.0)**: Settings → ♿ Accessibility — 🔠 text size 90 / 100 / 115 / 130 % (menus, cards, tips, toasts and the names on the map; the driving, walking and tab-bar controls keep their size and the top bar grows only a little on an upright phone), 🌙 night darkness slider (lighter nights keep the lamps and night music), 🧘 reduce motion (now also stops the camera gliding and starts on when the phone asks for less motion), 🎨 colour-blind friendly farmer colours (an Okabe–Ito / Paul Tol set; each farmer keeps their slot), 🕹️ walking joystick on the right. Per device.
- **Engine, gears and load (v0.60.0)**: hand-driven machines now run a real drivetrain (`src/sim/drivetrain.ts`): a diesel torque curve built from each machine's horsepower (torque rising below rated revs, the governor cutting it just above), a road range (D: 3 gears on Old Rusty, 4 on the others) and a field range (L: 5 / 7 gears), reverse, an automatic powershift that changes up where the next gear pulls harder and down when the revs sag or the engine lugs, a clutch that slips while pulling away, engine braking off the gas, and a PTO that loads the engine while a mower, seeder or combine header runs. Combines drive hydrostatically (no steps). The pedal still asks for a speed (cruise control unchanged); what the engine can give decides how quickly you get there. Load is real: rolling resistance by surface, tool draft and weight — a tractor with power to spare pulls a small plough in D, one matched to its plough lugs and blows its engine, and every plough or cultivator works in L at 15–25 km/h; a full trailer on a field may be too much for D too (you're told to shift to L). The speedometer gets a rev counter (an inner arc, coloured by load: cool, amber working hard, red and pulsing when it lugs) and the gear ("D2", "L5"). The engine sound follows the real revs and load: a deeper, rougher note under load, knocks when it lugs, a clunk on every gear change (steel-on-steel and the odd grind on Old Rusty's crash box, a soft hydraulic thunk on a powershift), gear whine in L and reverse, a hydrostat hum on combines, pops on the over-run; the exhaust smokes with the load and puffs black when you stamp on it. Friends' machines in a live session carry their engine in each pose, so everyone hears the same engine. Hired drivers keep the old sound model.
- **Koyota Haulux pickup (v0.61.0)**: a double-cab farm pickup (a parody — no real name, badge or grille) in the shop's new 🛻 Haulage tab for 21 000. It runs on real ute mechanics: a 2.8 L four-cylinder turbo diesel with 201 hp (150 kW) at 3 400 rpm and 500 Nm from 1 600 to 2 800 rpm on a torque curve, weak off boost below ~1 200 rpm, with about half a second of turbo lag; a six-speed automatic (3.6 / 2.09 / 1.49 / 1.0 / 0.69 / 0.58, final drive 3.91, 265/65 R17 tyres) behind a torque converter that multiplies torque up to 1.9× at its ~2 200 rpm stall and locks up from 2nd when cruising. The shift map changes up early on a light pedal, holds each gear to ~3 900 rpm when floored and kicks down when you stamp on it. D is 2H (rear-wheel drive); L is 4L (all four wheels, low range ×2.57). Air drag (Cd·A ≈ 1.15 m²) and car tyres (rolling resistance and grip by surface). On tarmac it does 0–100 km/h in about 11 s, cruises at 80 in 6th at ~1 300 rpm, and the farm governor holds it at 100. Weight moves: in 2H only the rear axle drives, so an empty pickup spins its rear wheels and bogs in fresh ploughing while 4L pulls it through, and a full tub over the rear axle gives 2H its grip back; pulling away shifts weight onto the rear. Off the tarmac it's slower: 70 km/h on grass, 55 on soil, 40 on loose ground and in 4L. Unlike the tractors it has real suspension (render only): each wheel follows the ground under it (12 cm bump, 10 cm droop) and the body rides on coil springs in front and leaf springs at the back (~1.35 Hz, damped), so it squats pulling away, dives under braking, leans in corners and sits down at the back with a load. The tub holds 1 000 L (≈ 750 kg of grain, inside its 1-tonne payload) and works like a trailer that needs no tractor: load at the silo, tip it back, take the combine's pipe alongside, deliver to the Mill, the Co-op or town. Its own sound: a busier four-cylinder note with a turbo whistle and soft automatic shifts (not yet checked by ear). Not done: 4H (D is always 2H); towing a trailer with the pickup; hitting scenery only bounces it (only machine-to-machine crashes wreck it). Orders start at 2 000 L, so a tub load sells at the self-delivery price.
- **Shorter bonnet on the pickup (v0.61.1)**: the Koyota Haulux's bonnet is now about 1.2 m from grille to windscreen instead of 1.6 m, clearly shorter than the tub. The windscreen and A-pillars sit 0.3 m further forward and the nose is 14 cm shorter. The wheelbase, the tub and how it drives are unchanged.
- **Raindrops on the screen (v0.62.0)**: while it rains the screen becomes a wet pane of glass. Small beads gather and dry; bigger drops cling, then slide down in jerks and leave a line of tiny beads behind. Each drop is a little lens: it shows the farm behind it upside down and soft, with a dark rim and a glint of sky (dimmer at night). Drizzle brings a few drops, heavy rain many; the glass gets wet within a few seconds of the rain starting and dries off over about half a minute after it stops. It works in every camera (farm view, chase camera, on foot). It's one of the 🎬 Premium look switches (💧 Raindrops on the screen when it rains, on by default), so like glow it rests on 🔋 Battery and while ⚖️ Auto has stepped the quality down; with 🧘 Reduce motion the drops stay put instead of sliding. Not on album photos, and nothing collects on the glass when it snows.
- **Storm clouds (v0.63.0)**: clouds follow the rain. A clear day stays clear; drizzle brings a broken grey lid; heavy rain packs the sky with dark, low storm cloud, dims the sun and greys the light. The cloud layer you see when zoomed right out darkens and thickens the same way.
- **Headset tabletop mode, step 1 (v0.64.0)**: on a Meta Quest, open the game in the Quest Browser and tap 🥽 in the view buttons. Your farm appears as a 3D model on your table: in passthrough (mixed reality) where the headset has it, else in VR with a simple floor. Grip and drag to move the farm, both grips to zoom and turn it, the thumbsticks to glide, zoom and turn, trigger to tap a field or machine (a name card floats over it), A/X to put the table in front of you again, B/Y or the ✕ Leave sign to go back. Same game, same save and co-op; the button only shows where a headset is available. Menus and cards come into the headset in step 2.
- **Headset fixes (v0.64.1)**: the 🥽 button is for headsets only. Android phones' Chrome also offers handheld AR, so it now shows on Android only in a headset browser (Quest, Pico). iPhones never see it, and computers only with a VR headset connected. Leaving the headset always clears the table's edge clipping and the camera's headset distance. A headset session no longer counts as the page being away: no catch-up jump and no co-op hand-off. Tapping a pen, plant or silo no longer brings back an old field's name card.
- **Driving in the headset (v0.65.0)**: tap a machine on the table and touch 🎮 Drive on the front edge. Right trigger is the gas, left trigger the brake, left stick steers, and the table follows the machine like a remote-control model. The rest is on the table's edges: the dash (speed, gear, what to do next), Exit cab and Leave along the front; the gearbox (D N R L), Cruise and Straight line down the left edge; the machine's tool buttons (Hitch, Lower, On, Seed, Load, Tip, Unload, Deliver, Tow…) down the right edge. They are the same buttons as on the phone and light up the same way. Press a card by touching it with the controller, or point at it and press A/X. Grips still zoom and turn the table.
- **Tow fixes (v0.65.1)**: a friend sitting in a stuck machine no longer holds it in the hole. The rope now drags it all the way out and a few metres clear before it comes off, so it doesn't roll straight back in. The friend in the stuck cab helps only by giving gas the way the rope pulls (reverse when you're pulled out backwards), so they come away from the hole, not back into it. A rope that comes off half way leaves it stuck again (tie on again or call the neighbour), never frozen.
- **Ploughing in D blows the engine again (v0.65.2)**: since the transmission update, a tractor with power to spare (Bramble 90 with the 4 m plough, for one) could plough in D and nothing happened. Now every tractor with a plough or cultivator down in the soil in D strains its engine until it blows. A bigger tractor just lasts a little longer (5 s for one matched to its tool, up to about 8 s). L pulls any of them all day.
- **A more lived-in valley (v0.66.0)** — the meadow is no longer one flat green: lusher and paler drifts, small patches, dry spots, and a softer, more natural green in place of the flat bright one (tufts match it). Farm yards are worn gravel with a lane in from the road, turning rings, oil and wet spots, and grass creeping in at the edges; fields have an uncut strip round the edge and a worn gateway. Machines now leave tyre marks that fade with time: faint on grass, ruts on soil, deeper on ploughed ground, grey in the snow, none on tarmac. Marks are off in battery saver and on the lowest quality steps.
- **Sharp farm yards (v0.66.1)** — yards were drawn into the 1-pixel-per-metre ground texture and looked blurry and low-res up close. Every gravel yard (farmyard, co-op, mill, lumber yard) now has its own fine texture at 20 cm a pixel: grain, pebbles with light and shadow, crisp lane ruts and turning tracks, oil drips, and grass blades at the edges.
- **Brighter, sunnier valley (v0.66.2)** — v0.66 had made the ground feel dark and dull. The meadow is a sunny green again (brighter, but not the old flat neon), and the yards are lighter, warmer gravel with softer dark patches; all the new detail stays.
- **Brighter still (v0.66.3)** — one more step up: a light, fresh spring-green meadow and sunny sand-coloured yards, kept just short of the old neon look.
- **Shorter tyre trails (v0.66.4)** — tyre marks now fade within seconds to a minute (grass ~20 s, yard ~30 s, snow ~40 s, soil ~45 s, ploughed ~60 s) instead of minutes, at most 900 marks instead of 3200, and fading no longer re-sends every mark to the graphics chip: only the ones still showing, twice a second.
- **Steering end-stop haptic (v0.67.0)** — when the on-screen wheel reaches full lock either way you feel a firm knock. Works on iPhone (iOS 18 and later, via the system switch haptic) and on Android (vibration); it re-arms once you turn back a little. Off with ⚙️ 📳 Vibration.
- **Fast tests**: game rules are unit-tested through `step()` (77 tests then, 96 now, in about 2 s) and the browser test is
  UI-only in `?test` mode, 3 screen sizes in parallel: about 25 s instead of 17 min (see *Tests* below).
- Physics stays deterministic (`src/sim/physics.ts`, + − × ÷ √ only) and adds about 0.4 µs per tick; hired
  drivers are unchanged.

Fix **M5.7 (driving camera)**:
- **Zoom keeps following**: zooming in or out while driving (mouse wheel, pinch, double tap) no longer leaves the
  camera behind. The top-down view keeps following your machine and zooms around it. Each view remembers its own
  zoom when you switch with the camera button.
- **Smooth at low speed**: the chase camera's look-ahead eases in and out, and the camera glides after the machine,
  so pulling away and braking no longer jerk the view. Driven machines also move along a smooth curve between the
  game's 10 updates a second instead of in straight steps. The typical camera jolt is about 6× smaller.

Fix **M5.8 (natural ride)**: machines no longer rock in a steady rhythm on fields. The ground under the tyres
is now irregular, random-looking relief (the same at the same spot) instead of repeating waves. About a third of a
field is nearly smooth and some patches are bumpier, and the movement is about half as strong overall. Across
ploughed soil the body now rolls at most about ±1° instead of ±3°.
Part of the same fix — **no suspension, air in the tyres**: farm machines don't have car suspension, so the body no longer
sways on its own over still wheels. The whole machine (body, wheels and tool) tilts and bobs together as one rigid
unit, sprung only by its big air-filled tyres. That gives a quicker, softer, slightly springy bounce (about 2 Hz) that
dies out in under a second, and the tyres visibly squash where the weight leans onto them: the front tyres when
braking, the rears when pulling away, the outside tyres in a turn.

Milestone **M5.9 (player-driven progression)** — you choose what kind of farm to build; money is the only gate:
- **No level locks anywhere.** Every machine in the 🛒 Shop, every field in 🗺️ Land, every seeder crop (corn,
  sunflower, soybean… from day one) and hired drivers are open from the start. No more 🔒 "Lv N" buttons.
- **Loans follow the farm**: the bank lends ¾ of what your land and machines are worth plus twice the last 6 days'
  income (never less than 30 000). Interest is now 2% a season, so a bad buy on credit stings a little.
- **Goals instead of "next unlock"**: pin a machine, a field or a savings target (🎯 in the Shop, Land or Goals
  sheet) and the pill shows "🎯 Bramble Reaper 5 · 18 400 to go", then "ready to buy!". The Goals sheet suggests
  a few sensible next goals from what your farm owns (no harvester → a harvester, lots of land → wider tools…),
  never forces one. Shop and Land mark each item "✓ can buy now" or "🐷 N to go".
- **Daily tasks and orders follow your farm**: harvest tasks only once you own a harvester, delivery tasks with a
  trailer; targets, rewards and order sizes grow with your land; customers order what you grow or store.
- **Farm milestones replace level-ups**: first harvest, first own-drive delivery, 10 ha worked, 100 000 L sold,
  debt-free… each recorded with its day as your farm's history, with a few coins or a farm title. They unlock nothing.
- **XP/level became ⭐ Reputation**: a light score in the top bar that only adds up to +30% to daily-task and
  chest coins (+3% per level). Kept because everything already feeds it and it's a nice "how much we've done" number.
- **Starter guide only for the first ~10 minutes** (harvest F2 → sell → plough → sow), then you're free.
- Saves move to format v5 (old careers migrate automatically, past "firsts" are recorded quietly).

Milestone **M6 (save system)** — close the game any time; the farm carries on gently while you're away:
- **Offline catch-up**: 1 real hour away = 1 game day, at most 3 game days, nothing under 2 minutes. Crops grow
  through the days crossed (winter's slower growth included), hired drivers finish their running job in the real time
  that passed, Valley Freight trucks arrive and pay, prices move each midnight and upkeep is charged at **half**.
  Nothing decays or is lost. It takes about half a millisecond.
- **"While you were away…"** card on opening: time away, game days passed, jobs finished, fields ready, truck money,
  upkeep, the coin total and any milestones reached on the way — one calm card instead of a burst of toasts.
- **Autosave** every 10 s, when the tab is hidden and when the page closes. Every save counts a revision and keeps
  the last 20 `(revision, farmer)` pairs, so two copies of a farm can be told apart later.
- **Rolling backups** per farm: start of this play session, within the last hour, start of the latest game day,
  plus the copy replaced by an import or restore. A damaged save opens from the newest backup with a toast.
  ☰ → **Saves & backups** (and 🗂️ on My farms) lists them with Restore; restoring keeps the current save as a backup.
- **Export / import** a `.farm` file (gzip JSON). Phones offer the share sheet (WhatsApp, Drive, AirDrop…), PCs
  download it. Import checks you're on the farm's list of farmers, then compares the copies: newer → continue from
  the file, older → keep yours, separately moved on → you pick. The copy you don't pick is kept as a backup.
- **My farms** (was "My careers"): ready fields per farm, 📤 Export, 🗂️ Backups, 🗑️ Delete (tap twice; the owner deletes it online too, a friend only removes their copy), 📥 Import,
  "Saved in this browser. Export a backup now and then", and a one-time "Add to Home Screen" tip on iPhone/iPad.
  The browser is asked to keep the farm's storage (`navigator.storage.persist()`) once you create a farm.
- Hired drivers now turn on the same circle as hand driving (each machine's full-lock radius, the same tyre grip,
  slowing for headland turns, backing up a little to reach a point beside them).
- Saves stay format v6; the migrations scaffold (`src/save/migrate.ts`) upgrades any older save on open or import.

Milestone **M7 (together while apart)** — friends who play at different times feel each other on the farm:
- **Farm journal** (📖 by the camera button, badge = friends' news + gifts waiting): who did what, grouped by day,
  with each farmer in their colour and filter chips per farmer. **Hand-offs** link the steps of one field
  (🔗 vortex ploughed → hsay sowed → you harvested). Tap 🙏 on a friend's line to say thanks; it shows up for them.
- **"While you were away…"** now lists friends' news (thanks and gifts for you first, then harvests, goals and sales)
  and the coins the farm earned. **🔁 Replay** plays a short ghost time-lapse of friends' machines driving their
  routes since you last looked (6–15 s, name tags in their colour, a caption of what they did; Skip any time).
- **Notice board**: short notes, optionally pinned to a field (📌 on its sign and its field card). Friends can
  "I'll do it", then ✓ done (which thanks the writer's note automatically) or remove.
- **Gifts**: a free flower once a day, or goods from storage, left on the porch for one friend; unwrapping puts
  goods back in storage. Waiting gifts stand as little crates in front of the farmhouse.
- **Keepsakes** (☰ → Farmers): each farmer picks a mug, cap, guitar, kite… that stands on the porch on a ring in
  their colour and glows softly if they played in the last day. Farmers list shows "played today" too.
- **Traces**: field signs say who sowed it and when ("🌱 hsay · D3", growth bar, ✨ ready); soil is faintly tinted in
  the colour of whoever worked it last.
- **Shared weekly farm goal** (odd weeks sell N litres, even weeks work N hectares, sized to the farm) with a bar
  showing each farmer's share; the reward goes to the farm when it fills.
- **Optional notifications** (☰ → Settings, off by default): field ready, freight paid, goal reached, hired job done,
  friends' news — only while the game is open in a background tab.
- **Stopping a job never undoes work**: Stop while driving by hand lifts the tool; Stop on a hired job parks it and
  keeps the coverage. A field with stopped work offers 🎮 Hop in or 🧑‍🌾 Auto-finish (only the driver's wage for
  what's left; the hired driver skips lanes already done). Taking over a hired job between lanes keeps its work too.
- Saves move to format v7 (adds the farm's `presence`: a bounded log of 1500 lines and 6000 track points).

**Opening shot (v0.23.0)**: every start plays an 8-second 3D sunrise fly-in over the farm (tractor on the lane, chimney smoke,
drifting clouds, then the title). Tap to skip; it is skipped when the phone asks for reduced motion and in tests.

Milestone **M13, step 1 (Farm Album)**: the 📷 button opens a scrapbook of polaroids; take your own (5 a day) or let big moments snap
themselves. Star the best, caption them, save them.

Milestone **M12, step 6 (decorations)**: eleven yard decorations in the Plants tab, plus a golden Valley Legend sign by the gate
once the Legend is finished.

Milestone **M12, step 5 (farmhouse upgrades)**: Plants tab → Farmhouse. Farmhouse, Big House and Manor each add something
visible to the house in 3D, and the bank counts half of the spend as farm worth.

Milestone **M12, step 4 (Farm Shop)**: Plants tab → 🏪 Farm Shop (60 000 coins). Everything the plants make sells for 10% more.

Milestone **M12, step 3 (Farm Book & Valley Legend)**: Goals sheet → 📖 Farm Book. About 85 stamps fill in by themselves
(crops, animals, machines, products, land, friends, seasons, wealth), each with who and when, plus a Valley Legend checklist
that ends in a title and 50 000 coins.

Milestone **M12, step 2 (strawberries & jam)**: strawberries are sown with a Planter, picked by a Berry Picking Crew (30% of
the berries) and made into jam at the new Jam Kitchen (strawberries + sugar).

Milestone **M12, step 1 (root crops)**: potatoes and sugar beet are sown with a Planter and lifted by the Ironoak Root Lifter
(or by Bill’s contractor); a Root cellar (Plants tab) keeps them, and beet feeds the Sugar Mill.

The 🛒 Shop is a vehicle store: pick a machine from the strip and it turns on a 3D turntable with its facts and a Buy button
(`src/render/preview3d.ts`, `shopSheet` in `src/ui/sheets.ts`).

Milestone **M11 (hired hands — optional)**: the 🧑‍🌾 Crew tab lets you hire up to six hands (90 coins a day each) and give
each up to three routine cards: look after a field (plough → sow your crop → harvest when ripe, over and over), do the
animal rounds every morning, sell a crop when the price is good, or sell eggs, milk and made goods. They use your own
machines and keep going while the game is closed. Code: `src/data/workers.ts`, `src/sim/workers.ts`, `src/ui/crew.ts`;
save format v11.

Milestone **M10 (production — optional)**: the 🏭 Plants tab lets you build a grain mill, bakery, dairy, oil mill, sugar
mill or spinnery. Each takes crops from the silo and eggs / milk / wool from the pens and makes flour, bread, cakes,
butter, cheese, oil, sugar or fabric, batch after batch, also while the game is closed. Choose recipes, upgrade for 2×
speed, or turn on auto-sell. Plants cost daily upkeep. Not yet: jam kitchen, pallets, orders for made goods.
Code: `src/data/production.ts`, `src/sim/production.ts`, `src/ui/production.ts`, `src/render/plants3d.ts`; save format v10.

Milestone **M9 (animals — optional)**: the 🐾 Animals tab lets you build a chicken coop, sheep pasture, cow barn or
pig sty on the fenced pastures, buy animals, feed them from the silo, collect eggs / wool / milk / pork every morning
(also while the game is closed), sell them, pet an animal once a day and give it a name. Nothing dies or gets ill — unfed
animals simply stop making things. Tap a pen in the world to open it. Not yet: grass, hay, silage, bales, manure.
Code: `src/data/animals.ts`, `src/sim/animals.ts`, `src/ui/animals.ts`, `src/render/animals3d.ts`; save format v9.

**Crop growth pace** (⚙️ Sound & settings, set by the farm's owner for everyone): Quick (wheat ≈ 36 min, the default),
Relaxed (≈ 2.4 h), Slow (≈ 6 h) or Real time (≈ 12 h). A slower pace is real time: crops also grow through the
time you are away (up to a week). `settings.growth` is optional in saves (missing = Quick), so no format bump.

Milestone **M8.5 (farm in the cloud)** — *in progress, behind the Firestore rules (`firestore.rules`) being published*:
- Signing in also signs you in online: username + PIN become a Firebase account (`<name>@rooftop-acres.farm`; the
  password is derived from the PIN, which never leaves the phone). A new name that is already taken online is refused.
- The phone running the farm uploads the save (gzipped, one Firestore document per farm) at most every 8 s and when
  it leaves; `codes/<CODE>` points a farm code at its farm. Opening or logging in reconciles this phone and the
  cloud: the newer copy wins; two copies that forked keep the one further along and back up the other (`replaced`).
- Joining by code on a phone with no copy fetches the farm from the cloud (only for its farmers). Live play stays
  peer-to-peer. Offline / `?local` / `?test` never touch the cloud. Code: `src/net/cloud.ts`, `src/save/cloudsync.ts`.
  Live check: `LIVE_FIREBASE=1 npx vitest run tests/cloud.live.test.ts`.

Milestone **M8 (play together live + weekly team jobs)**:
- **🌐 Put the farm online** (the globe by the farmer chips): it gets a 5-letter code **for good**. Friends who are
  farmers on it open Rooftop Acres → 🤝 **Join a friend** → type the code, once; after that the farm opens online
  for everyone. Peer-to-peer (WebRTC; the lobby is found over public Nostr relays), up to 6 farmers.
- **The farm stays up whether you are there or not**, like a farm on a server: opening it joins whoever is on it
  right now; if nobody is, your phone runs it (after catching up on the time it sat). When the farmer whose phone
  runs it leaves, closes the game or puts the phone away for a few seconds, the next farmer online takes it over —
  same code, same farm, nobody loses their cab. Coming back just joins it again. The owner can take a farm offline.
- Everyone plays the **same farm at the same time**: each drives their own machine, everything stays in step
  (lockstep with a check every 5 s that heals itself). A friend's chip gets a green dot; tap a name to follow them.
- **Driving on a friend's farm never waits for the network**: the machine you drive runs on your own phone and
  sends where it got to (a `pose`) ten times a second; the host plays those moves into the shared farm with a
  small buffer that grows on a bumpy link, so it glides on every screen and every copy stays identical. The soil
  you work shows under your tool at once. (Try a bad link between two tabs with `?local&lag=300`.)
- **😊 Emotes** float above your machine for everyone. A machine a friend is driving is theirs until they hop out
  or drop out.
- Joining saves a copy of the farm on the friend's device too. If their copy is newer, the host is asked whether to
  use it; nothing is thrown away (the other copy goes to backups).
- **🏆 Team job of the week** (open Thursday–Sunday): harvest the lent neighbour fields, the Mill Contract, or the
  Sowing Bee. Prep (ploughing, filling the 📦 co-op seed store) can be done alone any time and counts for you; the
  finale needs half the farm online together (at least 2) and is driven by hand. Each farmer beyond two adds 10%.
  Two trophies unlock **Co-op Gold** machines in the Shop. **🌙 Plan a farm night**: tick the times you can make;
  the best time gets a reminder.
- Saves move to format v8. Limits: strict networks without a TURN relay may fail to connect; there is no server,
  so the farm lives on its farmers' phones — a farmer who has never been on it can join only while someone is.

## Develop
```bash
npm install
npm run dev        # local dev server
npm test           # unit tests (Vitest), a few seconds
npm run build      # type-check + production build into dist/
npm run e2e        # build + browser smoke test in ?test mode, 3 viewports in parallel, then a two-tab co-op check (~40 s)
npm run e2e:full   # same with real 3D rendering + screenshots in test-results/ (before pushing to main)
```

### Tests
- **Game rules live in unit tests** (`tests/*.test.ts`): they drive the deterministic sim with `step()`, so
  thousands of ticks run instantly. Covered: the full loop (plough → sow → grow → harvest → sell), hand
  driving and cruise control (`src/ui/cruise.ts`, the same controller the drive UI uses), deliveries and
  star score, daily tasks and chest, hired drivers from the start, buying fields and machines, loans,
  and M5.9 progression (`tests/progression.test.ts`: no level locks, farm-value loans, goals and suggestions,
  farm-shaped tasks and orders, milestones, the v4 → v5 save migration) and the M6 save system
  (`tests/saves.test.ts`: catch-up cap, ripening, jobs, trucks, half upkeep, speed and determinism; revisions,
  lineage and backups; opening a damaged save; restore; newer / older / forked copies; `.farm` files; imports)
  and M7 (`tests/presence.test.ts`: two-farmer journal and hand-offs, relay lines, thanks, notice board, gifts,
  keepsakes, the weekly goal, the log bound, the v6 → v7 migration) and M8 (`tests/net.test.ts`: two sessions stay
  identical over 400 ticks, no impersonation, access check, desync healed, leaving frees the cab, a guest driving
  on its own phone over a laggy link stays identical and sees its worked soil at once;
  `tests/team.test.ts`: kinds, quorum, finale rules, seed store and payout, live deliveries, votes, Co-op Gold, v7 → v8).
- **The co-op check** (`tests/e2e/coop.cjs`): two tabs over `?local` (BroadcastChannel); the host opens the farm, a friend
  joins by code, drives and sees the host's note, both copies are identical at the same tick, the team sheet opens,
  and the friend is told when the host closes.
- **The browser smoke test** (`tests/e2e/smoke.cjs`) checks the UI only: login and careers, field card and
  confirm sheet, every sheet (and no 🔒 level buttons in Shop/Land), pinning a goal and the goal pill, drive mode (wheel, pedals, cruise, hide, exit), ☰ Saves & backups and
  export, My farms import / storage note, a keepsake from ☰ → Farmers, the journal, a 5-hour absence shows the "While you were away" card with a friend's
  news (and not twice), reload restores the career,
  no console errors. Game time is fast-forwarded with `window.ra.step(n)` instead of waited for.
- **`?test` mode** (add `?test` to the URL): no shadows, grass carpet or crop shells, tiny resolution and at
  most ~2 rendered frames a second; the sim, HUD and input run normally. `SHOTS=1` saves screenshots.

## Deploy
`.github/workflows/deploy.yml` runs on every push to `main` (and the current development branch):
`npm ci` → `npm test` → `npm run build` → publishes `dist/` to the **`gh-pages`** branch.
One-time setup: repository **Settings → Pages → Build and deployment → Deploy from a branch → `gh-pages` / `(root)`**.

Saves live in your browser (IndexedDB), one per career, autosaved every 10 s.
