# Frankfurt map data

`public/data/frankfurt.json` is the Frankfurt am Main Innenstadt (about 2.6 x 2.4 km of data; the
playable area is ~1.2 x 1.2 km) used by the `frankfurt` game map (`?map=frankfurt`, or the city
switch on the loading screen): Bankenviertel, Opernplatz, Hauptwache, Römerberg, Neue Altstadt,
Kaiserdom and the Main with the Eiserner Steg.

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).

## Regenerate

1. Download the raw Overpass data (bbox 50.1010,8.6610 to 50.1225,8.6970):
   - `q.txt` -> save the JSON response as `tools/frankfurt/raw/frankfurt.json`
   - `q2.txt` -> save the JSON response as `tools/frankfurt/raw/rels.json`

   e.g. `curl -s -A "sixt-city-mapbuilder/1.0" --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/frankfurt.json`
   (retry with backoff on 429/504 and alternate endpoints: overpass.private.coffee,
   maps.mail.ru/osm/tools/overpass, overpass.kumi.systems).
2. `node tools/munich/build-map.mjs frankfurt` writes `public/data/frankfurt.json`.
3. `node tools/frankfurt/extract-skins.mjs` writes `src/world/frankfurt/frankfurtData.ts`: footprints
   of the skyscrapers (curtain-wall skins, aviation lights) and of the half-timbered Römerberg /
   Neue Altstadt houses, plus the sandstone / plaster colour overrides.

Coordinates are metres around the Eschenheimer Turm: +x = east, +z = south.
