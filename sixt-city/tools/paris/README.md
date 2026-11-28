# Paris map data

`public/data/paris.json` is Paris 8e / 16e / 17e around the Place de l'Étoile and the Champs-Élysées
(about 2.2 x 1.8 km of data; the playable area is ~1.5 x 1.05 km) used by the `paris` game map
(`?map=paris`, or the city switch on the loading screen).

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).

## Regenerate

1. Download the raw Overpass data (bbox 48.8630,2.2827 to 48.8810,2.3182; the builder keeps
   48.8643,2.2852 to 48.8802,2.3158):
   - `q.txt` -> save the JSON response as `tools/paris/raw/paris.json`
   - `q2.txt` -> save the JSON response as `tools/paris/raw/rels.json`

   e.g. `curl -s -A "sixt-city-mapbuilder/1.0" --data-urlencode data@q.txt https://overpass-api.de/api/interpreter -o raw/paris.json`
   (overpass-api.de rejects curl's default User-Agent; on 429 / 504 retry with backoff on
   overpass.private.coffee, maps.mail.ru/osm/tools/overpass or overpass.kumi.systems)
2. `node tools/munich/build-map.mjs paris` writes `public/data/paris.json`.

The Avenue des Champs-Élysées is a single two-way way in OSM (no carriageway merge needed). Buildings
without a roof colour get grey zinc mansard roofs.

Coordinates are metres around the Arc de Triomphe: +x = east, +z = south.
