# Police models: credits

Both models are used under CC BY 4.0 (http://creativecommons.org/licenses/by/4.0/) and were
modified for the game (see `tools/police/`).

- **police-car.glb**: "2023 320i xdrive Politia Romana" by solid3DDD,
  https://sketchfab.com/3d-models/2023-320i-xdrive-politia-romana-e08a2a022380471aa2c59f9eb63f2012
  Changes: small parts simplified (2.7 M -> 0.63 M triangles), textures re-encoded; the Romanian
  livery is repainted to a German "POLIZEI" look at load time (`src/police/policeLivery.ts`).
- **officer-standing.glb**: "Standing Police Officer" by restore50,
  https://sketchfab.com/3d-models/standing-police-officer-28e5c50721ac4de1910198a0798d762b
  Changes: simplified (292k -> 20k triangles), textures resized, glow map removed.
- **officer-m.glb**: "PoliceMan" by SPP Animation Studio,
  https://sketchfab.com/3d-models/policeman-d47bb1f61fa340588b5801cdb63812c8
  Changes: materials converted to metal-roughness, textures resized, embedded clip removed.
- **officer-f.glb**: "Female Police Officer fully rigged 3d character" by Bad boy for life,
  https://sketchfab.com/3d-models/female-police-officer-fully-rigged-3d-character-e4f9e18ac0e34312a2e26cb1fd180fe4
  Changes: materials converted to metal-roughness, textures resized.

Walking / standing animation: the game's shared Mixamo clips (`public/models/character/mixamo_anims.glb`).
