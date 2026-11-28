# Rome map data

`public/data/rome.json` is central Rome around Via dei Fori Imperiali, from Piazza Venezia to the
Colosseum (about 2.3 x 2.0 km of data; the playable area is ~1.2 x 1.05 km) used by the `rome`
game map (`?map=rome`).

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).

## Regenerate

1. Download the raw Overpass data (bbox 41.883,12.474 to 41.901,12.502):
   - `q.txt` -> save the JSON response as `tools/rome/raw/rome.json`
   - `q2.txt` -> save the JSON response as `tools/rome/raw/rels.json`

   e.g. `curl -s -A "sixt-city-mapbuilder/1.0" --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/rome.json`
   (overpass-api.de rejects curl's default User-Agent; if it answers 429, back off and try
   overpass.private.coffee, maps.mail.ru/osm/tools/overpass or overpass.kumi.systems)
2. `node tools/munich/build-map.mjs rome` writes `public/data/rome.json`.

Via dei Fori Imperiali is mapped as a patchwork of service ways (closed to private cars, partly split
into one-way halves); the builder replaces all of them with one wide two-way boulevard that ends on
the axis of the Arco di Costantino (the SIXT station and the Item Drive stand on it).

Coordinates are metres around the Arco di Costantino: +x = east, +z = south.
