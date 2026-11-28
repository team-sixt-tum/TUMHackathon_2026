# New York map data

`public/data/newyork.json` is Lower Manhattan around Lower Fifth Avenue / Greenwich Village
(about 1.8 x 1.9 km of data; the playable area is ~1.2 x 1.3 km) used by the `newyork` game map
(`?map=newyork`, or the city switch on the loading screen).

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).

## Regenerate

1. Download the raw Overpass data (bbox 40.7258,-74.0068 to 40.7432,-73.9854):
   - `q.txt` -> save the JSON response as `tools/newyork/raw/newyork.json`
   - `q2.txt` -> save the JSON response as `tools/newyork/raw/rels.json`

   e.g. `curl -s -A "sixt-city-mapbuilder/1.0" --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/newyork.json`
   (Overpass is often overloaded: retry with backoff across overpass-api.de, overpass.private.coffee,
   maps.mail.ru/osm/tools/overpass and overpass.kumi.systems.)
2. `node tools/munich/build-map.mjs newyork` writes `public/data/newyork.json` and, via
   `tools/newyork/style.mjs`, `src/world/newyork/nycRooftops.ts` (fire escapes and rooftop water
   tanks) and the brownstone / brick / cast-iron facade colours with flat Manhattan roofs.

Coordinates are metres around the Washington Square Arch: +x = east, +z = south.
