# GTA SIXT — Open-World Car Rental Game

A GTA-inspired open-world 3D browser game built at hackaTUM 2026 for SIXT, using **Three.js**, **TypeScript**, **Rapier** physics, **React** and **Vite**.

Walk through **Blau Weiß City** (Munich's Altstadt), pick any car from the SIXT fleet, test-drive it with real physics, collect extras on the Item Drive and book it for real through the SIXT MCP, right from the driver's seat.

**Play it live:** https://sixt-city-541398952412.europe-west3.run.app/

---

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

Production build: `npm run build && npm run preview`.

### Environment

Read from the environment or from `sixt-city/.env` (gitignored). All of them are optional:

| Variable | Purpose |
| --- | --- |
| `OPENAI_KEY` | Live voice calls with Rico and Cara (without it they fall back to text) |
| `RESEND_API_KEY`, `RESEND_FROM` | Booking confirmation email with PDF invoice (without the key no email is sent) |
| `VITE_CAR_NPCS` | `false` / `0` turns off drivers in traffic cars and carjacking, for more FPS (also `?carNpcs=0`) |
| `VITE_ONLY_MCP_AVAILABLE_MODELS` | `false` shows all fleet cars, not only those SIXT has available for your dates |

### Deployment

The root `Dockerfile` (build context = repository root) builds the game and runs `vite preview` on `$PORT` (default 8080). It is deployed to Google Cloud Run via `.github/workflows/deploy-cloud-run.yml`.

A static host is not enough: these server routes (Vite middlewares in `vite.config.ts`, `server/`, `lib/`) need Node, because the SIXT MCP sends no CORS headers and the API keys must stay on the server.

| Route | What it does |
| --- | --- |
| `POST /api/sixt-mcp` | Forwards JSON-RPC calls to the SIXT Customer MCP |
| `POST /api/intro/realtime-session` | Voice session for the opening call (Rico) |
| `POST /api/cara/realtime-session` | Voice session for the in-game call (Cara) |
| `POST /api/booking/send-confirmation` | Sends the confirmation email and PDF invoice via Resend |

---

## The Game Loop

1. **Opening call** — PLAY starts a phone call with Rico at *Rastplatz SIXT*, a motorway lay-by. By voice or by tapping the phone you choose city, pickup station (live from the SIXT MCP), date and rental days. The camera then dives into the tunnel towards the city.
2. **Pick a car** — At the SIXT pop-up station the fleet is parked with live MCP prices. Walk up to a car, press `I` for details, `E` to get in. Or carjack one from traffic.
3. **Item Drive** — Drive down Ludwigstraße towards the Siegestor and collect extras (child seat, snow chains, …) and protection packages as you drive through them. After a crash, an insurance offer appears on the road ahead.
4. **Cara calls** — The in-game assistant asks about your trip and adds fitting extras.
5. **Book** — Press `B`: the booking runs through the real SIXT MCP (`CreateBooking` … `ConfirmBooking`), and a confirmation email with PDF invoice is sent.

Along the way: Euro coins on the streets give a discount, a **SIXT × hackaTUM merch store** lets you dress up your character, and a sticker wheel lets you tag cars and walls.

**Demo mode** (loading-screen settings) is a fixed, repeatable run for the pitch: a car pulls up right after the intro, Cara follows a script (ski trip with a child), and the booking form is pre-filled.

---

## Blau Weiß City (Munich)

Munich is the main map and the one we focus on. The playable Altstadt inside the Altstadtring (~1.6 × 1.5 km: Stachus, Marienplatz, Frauenkirche, Odeonsplatz, Isartor, Sendlinger Tor, Ludwigstraße) is built from OpenStreetMap: every building with facades and roofs, lane markings, zebra crossings, traffic lights, tram tracks, trees and street lamps. The surrounding city is a backdrop fading into haze; barriers mark the edge.

The city is alive: traffic cars with seated drivers, pedestrians in Tracht, police patrols by car and on foot, and engine sounds per car model.

Map data © OpenStreetMap contributors (ODbL); see `tools/munich/README.md` for how `public/data/munich.json` is generated.

### Other cities (beta)

These maps are built the same way but are smaller and less polished. Each has its own SIXT station, Item Drive and landmark finish gate. Choose them on the opening call, or with `?map=<id>`:

| City | `?map=` | Finish gate |
| --- | --- | --- |
| Berlin Mitte | `berlin` | Brandenburger Tor |
| Hamburg Altstadt | `hamburg` | Rathaus |
| Frankfurt Innenstadt | `frankfurt` | Eschenheimer Turm |
| Paris Champs-Élysées | `paris` | Arc de Triomphe |
| Barcelona | `barcelona` | Arc de Triomf |
| Roma · Fori Imperiali | `rome` | Arco di Costantino |
| Amsterdam | `amsterdam` | Rijksmuseum |
| New York · Greenwich Village | `newyork` | Washington Square Arch |
| Mallorca | `mallorca` | Porta de Mallorca |

Cities are listed in `src/config/cities.ts`; see `docs/ADDING_A_CITY.md` to add one.

---

## Controls

### On Foot
| Key | Action |
| --- | --- |
| `W` `A` `S` `D` / Arrows | Walk |
| `Shift` | Sprint |
| `Space` | Jump |
| Mouse | Camera (click to lock pointer, or drag) |
| `E` | Enter car (or carjack) |
| `I` | Car info |
| `K` | Sticker wheel (`Enter` places) |

### Driving
| Key | Action |
| --- | --- |
| `W` / `S` | Accelerate / brake & reverse |
| `A` `D` | Steer |
| `Space` | Handbrake & drift |
| `C` | Chase / cockpit camera |
| `E` | Exit car |
| `B` | Book this car |
| `Q` | Drop last collected item |
| `F` | Repair / flip car |
| `R` | Radio wheel (arrows pick a song) |
| `N` | Next song |

### Global
| Key | Action |
| --- | --- |
| `M` | Mute |
| `F3` | FPS counter & debug info |
| `X` | Close booking overlay |
| `Esc` | Release pointer |

Touch controls appear automatically on mobile.

---

## Architecture

```text
src/
├── config/      # cities, fleet (vehicleRegistry), graphics presets, feature flags, demo mode, radio
├── engine/      # 60 Hz physics loop, renderer, Rapier world, input
├── world/       # GameMap contract, road routing, one folder per city, merch store
├── intro/       # Opening call: Rastplatz set, cutscene, realtime voice client
├── outro/       # Drive-off cutscene after booking
├── vehicles/    # GLB loader, vehicle physics, damage, fleet spawning
├── character/   # Player controller, wardrobe, seated occupants
├── traffic/     # Traffic cars and carjacking
├── police/      # Lane graph, patrol cars and foot patrols
├── npcs/        # Pedestrians
├── upsell/      # Item Drive, extras catalog, insurance gates
├── mcp/         # SIXT MCP client (stations, offers, booking)
├── booking/     # Booking showroom, confirmation email client
├── coins/ stickers/ wardrobe/ inventory/
├── audio/       # Engine synthesis, radio, voice ducking
└── ui/          # React HUD, phone, booking modal, minimap, loading screen
```

---

## Radio

SIXT FM plays 12 original songs generated with Google Lyria. The playlist is `src/config/radioPlaylist.json`, the MP3s live in `public/audio/sixt-fm/`, volumes in `src/config/radioConfig.ts`. To (re)generate songs you need a Gemini API key with billing:

```bash
echo "GEMINI_API_KEY=your-key" > tools/music/.env
python3 tools/music/generate_tracks.py              # only missing files
python3 tools/music/generate_tracks.py --only 4 --force
```

## Police

BMW patrol cars and officer pairs on foot patrol Munich along a lane graph built from the road network; now and then a car pulls over and can be taken. Settings in `src/police/policeConfig.ts` (test with `?police=12&policeSeed=7`). Models and credits are in `public/models/police/`.

## Adding Car Models

Drop a `.glb` into `public/models/vehicles/` and point the matching entry in `src/config/vehicleRegistry.ts` at it (`modelPath`, `scale`, `rotation`, wheel positions, physics). A missing model never breaks startup: a procedural car is used instead. `npm run optimize-models` compresses the models (also runs before `dev` and `build`).

## Debug

In the browser console: `__SIXT_CITY__.introCity('munich')`, `__INTRO_SAY__('Munich airport, tomorrow, a week')`, `__SIXT_CITY__.getPoliceInfo()`, `__SIXT_CITY__.getIntroTraffic()`.
