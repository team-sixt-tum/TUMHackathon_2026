# Munich map data

`public/data/munich.json` is the inner-city map of Munich (Altstadt, Maxvorstadt, Lehel,
Isarvorstadt; about 2.6 x 2.8 km) used by the `munich` game map.

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).
The game shows this attribution in the HUD while the Munich map is active.

## Regenerate

1. Download the raw Overpass data (bbox 48.1285,11.5630 to 48.1535,11.5985):
   - `q.txt` -> save the JSON response as `tools/munich/raw/munich.json`
   - `q2.txt` -> save the JSON response as `tools/munich/raw/rels.json`

   e.g. `curl -s --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/munich.json`
2. `node tools/munich/build-map.mjs` writes `public/data/munich.json`.

Coordinates are metres around the bbox centre: +x = east, +z = south.
