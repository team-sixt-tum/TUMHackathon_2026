# Adding a city

Every city map (Munich, Berlin, ...) is built by the same OSM city builder
(`src/world/munich/MunichMap.ts`) from a `CityConfig` (`src/world/munich/cityConfig.ts`).
Berlin (`src/world/berlin/`) is the reference for a new city.

## Files a new city adds (keep shared-file edits to the few lines listed below)

1. `tools/<city>/q.txt`, `q2.txt`, `README.md` – Overpass queries (copy Berlin's, change the bbox).
   Raw downloads go to `tools/<city>/raw/` (gitignored: add the line to `.gitignore`).
   Overpass is often overloaded: retry with backoff and alternate endpoints
   (overpass-api.de, overpass.private.coffee, maps.mail.ru/osm/tools/overpass, overpass.kumi.systems).
2. `tools/munich/build-map.mjs` – one entry in `CITIES` (bbox + origin; put the origin on the
   finish-gate landmark). If the run boulevard is two one-way carriageways, merge them with
   `mergeDualCarriageway(...)` like Berlin does. Run `node tools/munich/build-map.mjs <city>`.
3. `public/data/<city>.json` – the generated map (keep it around 1–2 MB).
4. `src/world/<city>/<city>Config.ts` – the `CityConfig`: playable box (smaller than Munich,
   ~1–1.5 km), SIXT station street + spot, drive direction, Item Drive start/end, finish gate,
   building overrides, replaced OSM ids, districts, palm boulevards, candelabra streets,
   arch banner (`{ block, script, band }`) and flag drawer.
5. `src/world/<city>/<city>Landmarks.ts` – bespoke landmarks (`buildLandmarks`), using the shared
   helpers exported from `munichLandmarks.ts` (materials, columns, statues, fountains,
   `findSafeSpot`, `animateWater`) and `ParkedCarBatch.bakeStatic` at the end. The finish gate
   must be drivable through its centre (physics boxes only on the piers / walls).
6. Shared one-liners: `MapId` union + `MAP_LABELS` entry in `src/world/GameMap.ts`,
   one entry in `src/world/cities.ts`, the map paragraph in `README.md`.

## Verify

- `npx tsc -b` and `npx vite build` pass.
- `?map=<city>` loads without page errors; player spawns at the SIXT station; 15 cars parked;
  entering a car shows the Item Drive (upsell markers) along the run; the run's last points go
  through the finish gate (`window.__SIXT_CITY__.getMapInfo()`, `placePlayer(x, z, yaw)` to look around).
- Munich and Berlin still load unchanged.
