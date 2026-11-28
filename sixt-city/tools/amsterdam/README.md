# Amsterdam map data

`public/data/amsterdam.json` is Amsterdam's Museumkwartier and the southern canal ring around the
Rijksmuseum (about 1.6 x 1.7 km of data; the playable area is ~1.0 x 1.15 km). The `amsterdam`
game map (`?map=amsterdam`, or the city switch on the loading screen) uses it.

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).

## Regenerate

1. Download the raw Overpass data (bbox 52.350,4.868 to 52.370,4.904; the builder crops it). Overpass
   is often overloaded: retry with backoff and alternate endpoints (overpass-api.de,
   overpass.private.coffee, maps.mail.ru/osm/tools/overpass, overpass.kumi.systems), and send a
   User-Agent (`curl -A "sixt-city-mapbuilder/1.0"`) because overpass-api.de answers 406 to curl's default one.
   - `q.txt` -> save the JSON response as `tools/amsterdam/raw/amsterdam.json`
   - `q2.txt` -> save the JSON response as `tools/amsterdam/raw/rels.json`

   e.g. `curl -s -A "sixt-city-mapbuilder/1.0" --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/amsterdam.json`
2. `node tools/amsterdam/prepare.mjs` merges the two overlapping one-way carriageways of
   Stadhouderskade between Leidseplein and the Rijksmuseum into one boulevard
   (writes `raw/amsterdam-merged.json`; the SIXT station and the Item Drive stand on it).
3. `node tools/munich/build-map.mjs amsterdam` writes `public/data/amsterdam.json`.
4. `node tools/amsterdam/canal-houses.mjs` writes `src/world/amsterdam/amsterdamGen.ts`: the facade
   of every narrow canal house (for the bespoke white gables and the dark-brick overrides) and the
   canal bridges (humpback decks, parapets, lanterns).

Coordinates are metres around the centre of the Rijksmuseum passage: +x = east, +z = south.
