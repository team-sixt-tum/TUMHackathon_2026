# Barcelona map data

`public/data/barcelona.json` is Barcelona around the Arc de Triomf (about 2.0 x 1.7 km of data; the
playable area is ~1.26 x 0.96 km) used by the `barcelona` game map (`?map=barcelona`, or the city
switch on the loading screen): Passeig de Sant Joan (Dreta de l'Eixample / Fort Pienc), the Arc de
Triomf, Passeig de Lluís Companys, the Parc de la Ciutadella with the Cascada, Sant Pere and the Born.

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).

## Regenerate

1. Download the raw Overpass data (bbox 41.381,2.166 to 41.400,2.195):
   - `q.txt` -> save the JSON response as `tools/barcelona/raw/barcelona.json`
   - `q2.txt` -> save the JSON response as `tools/barcelona/raw/rels.json`

   e.g. `curl -s -A "sixt-city-mapbuilder/1.0" --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/barcelona.json`
   (overpass-api.de rejects curl's default User-Agent; retry with backoff on other endpoints when overloaded)
2. `node tools/munich/build-map.mjs barcelona` writes `public/data/barcelona.json`.
3. `node tools/barcelona/eixample.mjs` colours the Eixample blocks (ochre / cream facades, flat roof
   terraces) and writes `src/world/barcelona/eixampleFacades.ts` (street facades for the iron balconies
   and the glazed miradors on the chamfered corners).

The builder merges the two one-way carriageways of Passeig de Sant Joan between Plaça de Tetuan and
the Arc de Triomf into one wide boulevard (the SIXT station and the Item Drive stand on it), and keeps
building:parts and footways only around the playable box (the Eixample is mapped in many parts).

Coordinates are metres around the Arc de Triomf: +x = east, +z = south.
