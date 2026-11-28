# SIXT City — Interactive Open-World Car Rental Experience

A playable, GTA-inspired open-world 3D web game built for the SIXT hackathon using **Three.js**, **TypeScript**, **Rapier (`@dimforge/rapier3d-compat`)**, **React**, and **Vite**.

Explore Munich on foot, walk up to any vehicle in the SIXT fleet, test-drive it across Munich's Altstadt streets with real physics, and complete a SIXT booking directly from the driver's seat.

---

## Quick Start

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

### Production Build

```bash
npm run build
npm run preview
```

---

### Deployment (Docker)

The server routes are Vite middlewares defined in `vite.config.ts` and `server/`, with shared code
in `lib/`. The browser cannot do their work itself: the SIXT MCP server sends no CORS headers, and
the OpenAI and Resend keys have to stay on the server.

| Route | What it does |
| --- | --- |
| `POST /api/sixt-mcp` | forwards JSON-RPC calls to the SIXT Customer MCP |
| `POST /api/intro/realtime-session` | short-lived voice session for the intro call (Rico) |
| `POST /api/cara/realtime-session` | short-lived voice session for the in-game calls (Cara) |
| `POST /api/booking/send-confirmation` | sends the booking confirmation email and PDF invoice via Resend |

- **Docker**: build the repository-root `Dockerfile` (build context = repo root). The image runs
  `vite preview` on `$PORT` (default 8080), which serves the built game and all routes above.
- **Local**: `npm run dev` or `npm run preview` serves the same routes.
- **Environment**: `OPENAI_KEY` for the voice calls (without it they fall back to text),
  `RESEND_API_KEY` and optionally `RESEND_FROM` for the confirmation email (without the key no
  email is sent), and `VITE_CAR_NPCS` (`true` by default; set to `false` or `0` to disable seated
  Trachten NPC drivers in traffic cars and GTA carjacking for maximum FPS; also supports `?carNpcs=0`).
  Read from the environment or from `sixt-city/.env` (gitignored).
- A static-only host is not enough: the routes need the Node server.

## Map

**München Altstadt** — Detailed playable Altstadt inside the Altstadtring (Stachus, Marienplatz, Frauenkirche, Odeonsplatz, Isartor, Sendlinger Tor, south end of Ludwigstraße; ~1.6 × 1.5 km) built from OpenStreetMap: every building with facades and roofs, lane markings that stop at junctions, edge and stop lines, zebra crossings, street lamps, traffic lights, tram tracks, trees. The surrounding city is a non-collidable backdrop fading into haze; barriers mark where the playable area ends. SIXT pop-up station with the fleet on Ludwigstraße. GTA-style afternoon sky and colour grade.

Munich map data © OpenStreetMap contributors (ODbL); see `tools/munich/README.md` for how `public/data/munich.json` is generated.

## Opening Call & City Choice

PLAY starts the phone call with Rico. It plays at **Rastplatz SIXT**, a motorway lay-by that belongs to no
city (`src/intro/IntroLocationSet.ts`, built in code): the player sits in a parked fleet car, the road runs
on under a sign gantry with one blue destination sign per city and into a tunnel. Picking a city turns its
sign SIXT orange and the camera cuts to it; when the call ends the camera dives under that sign into the
tunnel. While the call runs the city map is hidden and the car is borrowed from its parking bay.

The traffic driving past is the rental fleet itself (`src/intro/TrafficCarModel.ts`): every loaded fleet
car except the one the player sits in, in three levels of detail by distance to the camera. Up close it
is the car's own meshes (shared, no copy, cabin left out); from 30 m about a third of the triangles; from
85 m about 7 %, merged to one mesh per material. `__SIXT_CITY__.getIntroTraffic()` lists each car with
its current level and the triangle count per level.

On the call the player sets four things, by voice or by tapping the phone: **city, pickup station, date,
days**.

- **Cities** are listed in `src/config/cities.ts`. That one list feeds the gantry signs, the CITY buttons,
  what Rico offers, and the SIXT MCP station search. Add a city by adding an entry.
- **Stations** come live from the SIXT MCP (`SuggestLocations`) per city: `loadCityStations()` in
  `src/mcp/sixtMcpService.ts`. Rico gets them through his `set_city` tool, the phone shows them as buttons.
  Any other place can still be typed or said (`find_station`).
- **Offers** are then loaded for that city, station and dates (`sixtMcpStore.loadMunichOffers({ city, ... })`).
- **Maps**: each city has a `mapId`. Only Munich has a map so far; a city with `mapId: null` gets its own
  stations and prices but is driven in the Munich world. The hook for loading a city's map is
  `handleIntroComplete` in `src/App.tsx` (`trip.city`).

Dev aids (browser console, during the call): `__INTRO_SHOT__ = 3` holds a camera shot,
`__SIXT_CITY__.introCity('berlin')` lights a sign, `__INTRO_SAY__('Berlin airport, tomorrow, a week')`
sends a line to Rico as if spoken.

**Berlin Mitte** (`?map=berlin`, or the MÜNCHEN / BERLIN switch on the loading screen) — a smaller bounded map (~1.4 × 0.9 km) built the same way: SIXT pop-up station on Straße des 17. Juni in the Tiergarten, the Item Drive east past the Sowjetisches Ehrenmal, finish line through the centre passage of the Brandenburger Tor (bespoke model with Quadriga and Torhäuser) onto Pariser Platz and Unter den Linden; Reichstag with Foster's glass dome and the "DEM DEUTSCHEN VOLKE" portico, the stelae field of the Holocaust memorial, Buddy Bears, U/S-Bahn signs, Fernsehturm and Siegessäule on the horizon. Data © OpenStreetMap contributors (ODbL); see `tools/berlin/README.md`.

**Paris Champs-Élysées** (`?map=paris`) — a bounded map (~1.5 × 1.05 km) built the same way: SIXT pop-up station low down the Avenue des Champs-Élysées, the Item Drive up the avenue towards the Étoile, finish line through the grand vault of the Arc de Triomphe (bespoke model: four piers with the transverse vaults, coffered vault, Rude's and Cortot's sculpture groups, bas-reliefs, the grande frise, the attic with the victory shields and the hanging tricolore); Haussmann blocks in cream limestone with grey zinc mansards, Guimard Métro entrances, Morris columns, Wallace fountains and kiosks, the Grand Palais glass nave, and the Eiffel Tower, Sacré-Cœur and La Défense on the horizon. Data © OpenStreetMap contributors (ODbL); see `tools/paris/README.md`.
**Barcelona** (`?map=barcelona`) — a bounded map (~1.26 × 0.96 km) built the same way: SIXT pop-up station on Passeig de Sant Joan near Plaça de Tetuan, the Item Drive south-east down the boulevard through the Eixample, finish line through the opening of the Arc de Triomf (bespoke red-brick Neo-Mudéjar arch with the "Barcelona rep les nacions" frieze, Fames, tile bands and crowned corner turrets); Passeig de Lluís Companys with palms and trencadís benches, the Cascada of the Parc de la Ciutadella with Aurora's gilded quadriga, ochre / cream Eixample blocks with iron balconies and glazed miradors on the xamfrans, Metro "M" signs, the senyera on the welcome arch, Sagrada Família and Torre Glòries on the horizon. Data © OpenStreetMap contributors (ODbL); see `tools/barcelona/README.md`.
**Roma · Fori Imperiali** (`?map=rome`) — a bounded map (~1.2 × 1.05 km) built the same way: SIXT pop-up station on Via dei Fori Imperiali by Trajan's Forum, the Item Drive south-east past the Fora of Caesar, Augustus and Nerva, finish line through the centre arch of the Arco di Costantino (bespoke triple arch with giallo antico Corinthian columns, Dacian prisoners, tondi and the dedication on the attic); the Colosseum with its three arcaded orders and attic, the partly fallen outer ring, buttresses, cavea and hypogeum; the Vittoriano with its curved portico and gilded quadrigas, Trajan's Column, standing temple columns and column stumps of the Fora, umbrella pines, terracotta and ochre facades, Metro "M" signs, nasoni, and St Peter's dome on the horizon. Data © OpenStreetMap contributors (ODbL); see `tools/rome/README.md`.
**Amsterdam** (`?map=amsterdam`) — a smaller bounded map (~1.0 × 1.15 km) of the Museumkwartier and the southern canal ring: SIXT pop-up station on Stadhouderskade at Leidseplein, the Item Drive south-east along the Singelgracht, finish line through the cycle passage of the Rijksmuseum (bespoke red-brick Cuypers building with its towers, slate spires and the drivable central passage); canals with quay walls, humpback bridges with canal lanterns, houseboats and hundreds of parked bicycles, narrow dark-brick canal houses with white step, neck, bell and spout gables, the "I SIXT AMS" letters on Museumplein, the Concertgebouw with its golden lyre, Westertoren and A'DAM Toren on the horizon. Data © OpenStreetMap contributors (ODbL); see `tools/amsterdam/README.md`.
**New York · Greenwich Village** (`?map=newyork`) — a bounded map (~1.2 × 1.3 km) of Lower Fifth Avenue between the Flatiron District and Washington Square: SIXT pop-up station on Fifth Avenue at 14th Street, the Item Drive southbound down Fifth Avenue, finish line through the Washington Square Arch (bespoke white marble arch with the two Washington statues) into the park with its fountain; Union Square with Washington on horseback, brownstone and cast-iron facades with fire escapes and rooftop water tanks, green subway globe lamps, hot-dog carts, hydrants and steam stacks, the Flatiron Building at the north edge and the Empire State Building and One World Trade Center on the horizon. Data © OpenStreetMap contributors (ODbL); see `tools/newyork/README.md`.
**Hamburg Altstadt** (`?map=hamburg`) — bounded map (~1.06 × 0.94 km) around the Rathaus and the Binnenalster: SIXT pop-up station on Ballindamm, the Item Drive south-west along the Binnenalster past the Alsterfontäne and the Alsterdampfer at the Jungfernstieg, then across Rathausmarkt and through the main portal under the 112 m Rathaus tower (bespoke model with the copper helm, the emperors' gallery and the "LIBERTATEM QVAM PEPERERE MAIORES…" motto) into the columned Rathausdiele; St. Petri, St. Jacobi and St. Nikolai from OSM, U-Bahn cubes and Litfaßsäulen, Michel, Elbphilharmonie and Heinrich-Hertz-Turm on the horizon. Data © OpenStreetMap contributors (ODbL); see `tools/hamburg/README.md`.
**Frankfurt am Main** (`?map=frankfurt`) — the Innenstadt (~1.2 × 1.2 km): SIXT pop-up station on Neue Mainzer Straße between TaunusTurm and Commerzbank Tower, the Item Drive north through the Bankenviertel (Main Tower, Eurotheum, Opernplatz with the Alte Oper and its Pegasus) and along Hochstraße, finish line through the gateway of the Eschenheimer Turm (bespoke late-Gothic gate tower). Römer with its stepped gables and the Gerechtigkeitsbrunnen, half-timbered Ostzeile and Neue Altstadt, Paulskirche, the red-sandstone Kaiserdom tower, the Eiserner Steg over the Main, the blue Euro sculpture, glass curtain-wall skyscrapers with aviation lights, VGF U-Bahn signs, Messeturm, Westend Tower and Europaturm on the horizon. Data © OpenStreetMap contributors (ODbL); see `tools/frankfurt/README.md`.

## Controls

### On Foot
| Key | Action |
| --- | --- |
| `W` `A` `S` `D` / Arrow Keys | Walk (camera-relative) |
| `Shift` | Sprint |
| `Space` | Jump |
| `Mouse` | Orbit camera (click canvas to lock pointer, or click-drag) |
| `E` | Enter nearby rental vehicle |

### Driving
| Key | Action |
| --- | --- |
| `W` / `Up` | Accelerate |
| `S` / `Down` | Brake / Reverse |
| `A` `D` / `Left` `Right` | Steer (speed-sensitive) |
| `Space` | Handbrake & controlled drifting |
| `C` | Switch camera perspective (Chase / Cockpit) |
| `E` | Exit vehicle safely |
| `B` | Open "Book this car" overlay |

### Global / Debug
| Key | Action |
| --- | --- |
| `M` | Mute / unmute all sound |
| `R` | In the car: open / close the radio wheel. On foot: radio on / off |
| `←` `→` | Radio wheel open: pick a song (arrows don't steer while it is open) |
| `N` | Next song (fixed playlist order) |
| `F3` | Toggle FPS counter & debug telemetry |
| `X` | Close booking overlay |
| `Esc` | Release pointer lock |

---

## Architecture

The codebase separates 3D simulation, physics, procedural world generation, fleet configuration, React HUD, and mock booking logic into clean, focused modules:

```text
src/
├── types/game.ts                 # Shared domain types & HUD snapshot contracts
├── config/
│   ├── cities.ts                 # Selectable cities: gantry signs, phone buttons, MCP station search
│   ├── vehicleRegistry.ts        # Configurable SIXT fleet + GLB/glTF & physics profiles
│   └── graphicsPresets.ts        # Low / Medium / High render presets
├── engine/
│   ├── GameEngine.ts             # Fixed-timestep (60Hz) physics + interpolated render loop
│   ├── RendererManager.ts        # Sky shader, PMREM reflections, shadows & bloom
│   ├── PhysicsWorld.ts           # Rapier3D-compat world, collision groups & raycasting
│   └── InputManager.ts           # Keyboard & pointer-lock / drag mouse input
├── world/
│   ├── GameMap.ts                # Map contract & minimap source
│   ├── RoadRouter.ts             # A* routing over the road network
│   └── munich/                   # OpenStreetMap-based Munich Altstadt map & landmarks
├── intro/
│   ├── IntroLocationSet.ts       # Rastplatz SIXT: lay-by, city sign gantry, tunnel (opening call set)
│   ├── TrafficCarModel.ts        # Fleet cars as passing traffic, three distance-based detail levels
│   ├── IntroCutsceneScene.ts     # Seated driver with phone, camera shots, city sign cut, tunnel exit
│   └── realtimeVoice.ts          # WebRTC client for the live voice call
├── vehicles/
│   ├── VehicleAssetLoader.ts     # GLB/glTF loader with automatic procedural fallback
│   ├── ProceduralVehicleBuilder.ts # Clearcoat multi-part procedural cars (5 body styles)
│   ├── VehicleController.ts      # Rapier DynamicRayCastVehicleController + drift & stability
│   └── VehicleManager.ts         # Fleet spawning, interaction proximity & safe exit raycasts
├── character/
│   └── CharacterController.ts    # Rapier KinematicCharacterController + animated resort avatar
├── camera/
│   └── CameraController.ts       # Orbit, chase & cockpit views, speed FOV & collision avoidance
├── booking/
│   └── bookingService.ts         # Isolated mock SIXT booking calculator (ready for real API)
└── ui/
    ├── Hud.tsx                   # SIXT-branded HUD, radial speedometer & interaction prompts
    ├── Minimap.tsx               # Live HTML5 Canvas minimap
    ├── BookingModal.tsx          # Mock reservation flow with extras & confirmation code
    └── LoadingScreen.tsx         # Splash / launch screen
```

---

## In-Car Radio (Music)

SIXT FM plays 12 original songs generated with Google Lyria (Gemini API). The playlist
(order, title, fictional artist, generation prompt) is `src/config/radioPlaylist.json`;
the MP3s live in `public/audio/sixt-fm/`. The playlist plays in that fixed order and
starts over after the last song. A missing file is skipped; if all are missing the game
runs silently. Volumes are set in `src/config/radioConfig.ts`.

The current 12 songs were made in the Gemini app (Musik erstellen) from the prompts in
`radioPlaylist.json` and downloaded as "Nur Audio (MP3)". To swap in a song from the app,
start the watcher, then download the song; it copies only that one new file:

```bash
tools/music/take_next_download.sh 04-ring-road-drift.mp3   # waits for the next mp3 in ~/Downloads
```

Chrome lets the Gemini page start only one download per page load: reload the chat
before each song.

Alternatively, (re)generate songs via the API; you need a Gemini API key with billing
(Lyria has no free tier):

```bash
echo "GEMINI_API_KEY=your-key" > tools/music/.env   # gitignored
python3 tools/music/generate_tracks.py               # only creates missing files
python3 tools/music/generate_tracks.py --only 4 --force   # redo track 4
```

To add a song, append an entry to `radioPlaylist.json` and run the script. Generated
audio carries Google's inaudible SynthID watermark. The earlier commercial songs
(`public/audio/radio*.mp3`) are no longer used and are gitignored.

The music always plays: quieter on foot, louder in the car (full and unfiltered in the
cockpit view). On foot `R` turns the radio on / off and `N` skips to the next song.

In the car `R` opens the radio wheel (`src/ui/RadioWheel.tsx`): one slot per song,
arranged in a circle. The arrow keys step around it and tune in immediately; `R`,
`Enter` or `Esc` close it. While it is open the arrows don't steer, `W`/`S`/`A`/`D` keep
driving. The radio pauses with the booking overlay and is muted by `M`.

---

## Police Patrols (Munich)

BMW 320i patrol cars with two officers each drive the Munich streets: right-hand lane, smooth
turning curves at junctions, slower in bends, braking for the player, parked cars and each
other. Routes stay at least `PATROL_EDGE_MARGIN` (70 m) inside the map and only use the part
of the road network where every lane can reach every other one, so cars never hit a dead end,
never turn around and never vanish.

Now and then a patrol pulls over to the kerb; two officers then stand on the pavement. While it
stands there it is a normal drivable car (`E`), it cannot be rented (`B` does nothing). If the
player takes it, that patrol ends; otherwise it drives on after 45 to 90 s, but only when the
player is out of sight (38 m), so nobody sees officers appear or disappear.

- `src/police/policeConfig.ts`: `POLICE_NPC_COUNT` (how many officers) and `POLICE_SEED`
  (where they start and how they patrol), speeds, pull-over timing. URL override for testing:
  `?police=12&policeSeed=7`
- `src/police/TrafficNetwork.ts`: lane graph from the map's road centre lines
- `src/police/PatrolDriver.ts`: route choice, junction curves, speed profile, pulling over
- `src/police/PoliceSystem.ts`: cars, officers, switching between AI and physics car
- `src/police/policeLivery.ts`: repaints the Romanian livery to German "POLIZEI" at load time
- Models: `public/models/police/` (credits in `CREDITS.md`), rebuilt with
  `tools/police/build-police-car.mjs` and `tools/police/build-police-officer.mjs`

Debug (browser console): `__SIXT_CITY__.getPoliceInfo()`, `__SIXT_CITY__.getPolicePatrols()`,
`__SIXT_CITY__.simulatePolice(300, 6, seed)` drives 6 cars for 300 s game time without
rendering and reports lane deviation, turn rates and speeds.

Officer pairs without a car walk the pavements as foot patrols (rigged Mixamo models, walk / idle
blended by speed, "POLIZEI" patch on the back). They follow the same lane graph on the pavement
side, cross side streets at junctions and stop for the player. Patrol cars carry two seated
officers of the same models. Rebuild them with `tools/police/build-police-walkers.mjs`.
`__SIXT_CITY__.getFootPatrols()` lists where they are.

## Adding External 3D Vehicle Models (GLB / glTF)

1. Drop `.glb` or `.gltf` vehicle models into `public/models/vehicles/`.
2. Update the matching vehicle entry in `src/config/vehicleRegistry.ts`:
   - `modelPath`: Path relative to `public/` (e.g. `"/models/vehicles/porsche-911.glb"`).
   - `scale`, `rotation`, `positionOffset`: Adjust model orientation and alignment so the vehicle faces `+Z` and aligns with the chassis collider.
   - `wheelMeshNames`: Optional child mesh names (`frontLeft`, `frontRight`, `rearLeft`, `rearRight`) to enable steering and rolling wheel animations.
   - `wheelPositions`, `chassisDimensions`, `physics`: Tune wheel attachment points, collider size, and driving feel.

Missing or unplaced models never break startup — the loader checks availability cleanly and renders the built-in procedural clearcoat vehicle automatically.

---

## Known Limitations & Hackathon Notes

- **Mock Booking Flow**: All reservations, pricing, and confirmation codes in `src/booking/bookingService.ts` are clearly labeled mock data. Replace `submitMockBooking()` with the real SIXT booking API when moving beyond hackathon demo scope.
- **Procedural Assets**: All environment geometry, textures, ocean water, character, and fallback vehicles are generated procedurally in code so the project runs immediately out of the box with zero external binary dependencies.
- **Audio & Traffic**: Ambient traffic AI and WebAudio engine synthesis are intentionally omitted to keep frame rates locked at 60 FPS on laptops and keep the focus on responsive test-driving.
