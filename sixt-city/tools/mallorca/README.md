# Mallorca (Palma airport) map data

`public/data/mallorca.json` is Palma de Mallorca Airport (Son Sant Joan, PMI) and its
surroundings (about 3.4 x 2.4 km) used by the `mallorca` game map: the terminal and piers, the
multi-storey car park, surface car parks, the airport roads, aprons, taxiways, runways, aircraft
stands and boarding bridges. The playable part is the land side in front of the terminal plus the
aprons beside the piers (about 0.95 x 0.73 km); the rest is backdrop.

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).
The game shows this attribution in the HUD while the map is active.

## Regenerate

1. Download the raw Overpass data (bbox 39.5360,2.7120 to 39.5580,2.7520):
   - `q.txt` -> save the JSON response as `tools/mallorca/raw/mallorca.json`
   - `q2.txt` -> save the JSON response as `tools/mallorca/raw/rels.json`

   e.g. `curl -s -A sixt-city-map-builder --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/mallorca.json`
2. `node tools/mallorca/build-map.mjs` writes `public/data/mallorca.json`.

Coordinates are metres around 39.547 N, 2.729 E (the car park in front of the terminal):
+x = east, +z = south.

Differences to the Munich build: the airport's roads are almost all untagged `service` ways, so
service roads become drivable streets (car-park aisles and driveways do not, the car parks are
drawn as asphalt lots instead); main-road flyovers are flattened into at-grade roads; the
departures kerb (`level=2`) is kept. Untagged terminal / car park heights are set in `HEIGHT`.
