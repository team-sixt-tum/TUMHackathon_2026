# Hamburg map data

`public/data/hamburg.json` is the Hamburg Altstadt around the Rathaus and the Binnenalster (about
2.1 x 1.8 km of data; the playable area is ~1.06 x 0.94 km) used by the `hamburg` game map
(`?map=hamburg`, or the MÜNCHEN / BERLIN / HAMBURG switch on the loading screen).

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).

## Regenerate

1. Download the raw Overpass data (bbox 53.543,9.976 to 53.559,10.008):
   - `q.txt` -> save the JSON response as `tools/hamburg/raw/hamburg.json`
   - `q2.txt` -> save the JSON response as `tools/hamburg/raw/rels.json`

   e.g. `curl -s -A "sixt-city-mapbuilder/1.0" --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/hamburg.json`
   (overpass-api.de answers 406 to curl's default User-Agent).
   If Overpass keeps refusing `q2.txt`: `q.txt` already lists the relations (tags only), so their
   full geometry can be fetched one by one from the OSM API
   (`https://api.openstreetmap.org/api/0.6/relation/<id>/full.json`) and converted into the same
   `{ elements: [relation with member geometry] }` shape. The committed map was built that way
   (2026-11-28; the pedestrian-area and building:part relations of `q2.txt` are missing from it).
2. `node tools/munich/build-map.mjs hamburg` writes `public/data/hamburg.json`.

The builder merges Ballindamm's two one-way carriageways along the Binnenalster into one wide
boulevard (the SIXT station and the Item Drive stand on it); the junction fragments at the
Glockengießerwall end stay as they are.

Coordinates are metres around the Rathaus tower's centre: +x = east, +z = south.
