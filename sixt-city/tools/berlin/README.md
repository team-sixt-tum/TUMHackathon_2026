# Berlin map data

`public/data/berlin.json` is Berlin Mitte / Tiergarten around the Brandenburger Tor (about
2.5 x 2.0 km of data; the playable area is ~1.4 x 0.9 km) used by the `berlin` game map
(`?map=berlin`, or the MÜNCHEN / BERLIN switch on the loading screen).

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).

## Regenerate

1. Download the raw Overpass data (bbox 52.507,13.359 to 52.525,13.394):
   - `q.txt` -> save the JSON response as `tools/berlin/raw/berlin.json`
   - `q2.txt` -> save the JSON response as `tools/berlin/raw/rels.json`

   e.g. `curl -s --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/berlin.json`
2. `node tools/munich/build-map.mjs berlin` writes `public/data/berlin.json`.

The builder merges the two one-way carriageways of Straße des 17. Juni west of Platz des 18. März
into one wide boulevard (the SIXT station and the Item Drive stand on it).

Coordinates are metres around the Brandenburger Tor: +x = east, +z = south.
