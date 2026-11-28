# SIXT City — Interactive Open-World Car Rental Experience

A playable, GTA Vice City / Miami Beach-inspired open-world 3D web game built for the SIXT hackathon using **Three.js**, **TypeScript**, **Rapier (`@dimforge/rapier3d-compat`)**, **React**, and **Vite**.

Explore a sunlit golden-hour coastal city on foot, walk up to any vehicle in the SIXT Flagship rental lot, test-drive it across interconnected Miami Beach streets with real physics, and complete a mock SIXT booking directly from the driver's seat.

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

### Deployment (Vercel, project root `sixt-city`)

The server routes live in `sixt-city/api/` (Vercel serverless functions) and the shared code in
`sixt-city/lib/`. The browser cannot do their work itself: the SIXT MCP server sends no CORS
headers, and the OpenAI key has to stay on the server.

| Route | What it does |
| --- | --- |
| `POST /api/sixt-mcp` | forwards JSON-RPC calls to the SIXT Customer MCP |
| `POST /api/intro/realtime-session` | short-lived voice session for the intro call (Rico) |
| `POST /api/cara/realtime-session` | short-lived voice session for the in-game calls (Cara) |

- **Vercel**: create the project with Root Directory `sixt-city`. Vite is detected, `npm run build`
  produces `dist/`, and `api/` is deployed as functions. Add `OPENAI_KEY` under Settings →
  Environment Variables and redeploy. Without it the calls fall back to text.
- **Local**: `npm run dev` or `npm run preview` serves the same routes. The key is read from
  `sixt-city/.env` (gitignored, a line `OPENAI_KEY=...`) or the environment.
- **Not on serverless**: the driving-telemetry and protection routes (`/api/telemetry`,
  `/api/protection`) store files on disk and only run in dev and preview. The game works without them.

## Maps

| Map | URL | What it is |
| --- | --- | --- |
| **München Altstadt** (default) | `http://localhost:3000/` or `?map=munich` | Detailed playable Altstadt inside the Altstadtring (Stachus, Marienplatz, Frauenkirche, Odeonsplatz, Isartor, Sendlinger Tor, south end of Ludwigstraße; ~1.6 × 1.5 km) built from OpenStreetMap: every building with facades and roofs, lane markings that stop at junctions, edge and stop lines, zebra crossings, street lamps, traffic lights, tram tracks, trees. The surrounding city is a non-collidable backdrop fading into haze; barriers mark where the playable area ends. SIXT pop-up station with the fleet on Ludwigstraße. GTA-style afternoon sky and colour grade. |
| **Miami Beach** | `?map=miami` | The original hand-built golden-hour Miami block with the SIXT flagship lot. |

The start screen has a switch for both maps. Munich map data © OpenStreetMap contributors (ODbL); see `tools/munich/README.md` for how `public/data/munich.json` is generated.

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
| `X` | Reset vehicle upright |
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
| `Esc` | Release pointer lock / close booking overlay |

---

## Architecture

The codebase separates 3D simulation, physics, procedural world generation, fleet configuration, React HUD, and mock booking logic into clean, focused modules:

```text
src/
├── types/game.ts                 # Shared domain types & HUD snapshot contracts
├── config/
│   ├── worldLayout.ts            # Single source of truth for streets, blocks, bays & minimap
│   ├── vehicleRegistry.ts        # Configurable SIXT fleet + GLB/glTF & physics profiles
│   └── graphicsPresets.ts        # Low / Medium / High render presets
├── engine/
│   ├── GameEngine.ts             # Fixed-timestep (60Hz) physics + interpolated render loop
│   ├── RendererManager.ts        # Sunset sky shader, PMREM reflections, shadows & bloom
│   ├── PhysicsWorld.ts           # Rapier3D-compat world, collision groups & raycasting
│   ├── ProceduralTextures.ts     # Cached canvas textures (asphalt, stucco, sand, SIXT signs)
│   └── InputManager.ts           # Keyboard & pointer-lock / drag mouse input
├── world/
│   ├── WorldBuilder.ts           # Deterministic city orchestrator & animation updates
│   ├── RoadNetwork.ts            # 3x3 continuous street loop, lane lines, crosswalks & curbs
│   ├── Buildings.ts              # Art Deco & Miami Modern hotels + outer skyline
│   ├── SixtStation.ts            # SIXT Flagship showroom, canopy, pylon, lot & dynamic cones
│   ├── BeachAndOcean.ts          # Boardwalk, sandy beach, lifeguard tower & GLSL ocean shader
│   └── VegetationAndProps.ts     # Instanced wind-swaying palms, streetlights, benches & signs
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
    ├── Minimap.tsx               # Live HTML5 Canvas minimap synced to worldLayout.ts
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

## Pedestrians (NPCs)

People walk the sidewalks, pedestrian streets and park paths of the Munich map. They stop for
you on foot, jump aside when a car comes at them fast and get knocked over when you hit them.
Their number follows the graphics preset (10 / 18 / 26).

Models: three rigged RenderPeople characters (CC BY 4.0, credits in
`public/models/npc/CREDITS.md`). They are not in the repo; download them once with your
Sketchfab token (same as for the cars):

```bash
SKETCHFAB_API_TOKEN="your_token_here" python3 models/download_characters.py
```

`npm run dev` then builds light copies (`tools/optimize-characters.mjs`, ~40% triangles,
textures at most 1024 px). Without the files the player model stands in for every pedestrian.

- `src/config/npcConfig.ts`: model list, counts, speeds, distances
- `src/npc/NpcManager.ts`: spawning around the player, walking, reactions to cars and the player
- `src/npc/retarget.ts`: puts the Mixamo idle / walk / run clips onto any humanoid rig (Mixamo,
  Unreal, Biped, RenderPeople bone names)
- Walkways: `MunichMap.pedestrianPaths` (OSM pedestrian streets and park paths, plus sidewalks
  generated beside every drivable street)

Debug (browser console): `__SIXT_CITY__.getNpcInfo()`, `__SIXT_CITY__.getNpcPositions()`.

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
- **Audio & Traffic**: Ambient traffic AI is intentionally omitted (pedestrians exist, see above) to keep frame rates locked at 60 FPS on laptops and keep the focus on responsive test-driving.
