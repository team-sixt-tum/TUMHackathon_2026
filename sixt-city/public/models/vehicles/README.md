# External 3D Vehicle Assets

Drop `.glb` or `.gltf` vehicle models into this directory (`public/models/vehicles/`) and register or update their entries in `src/config/vehicleRegistry.ts`.

## Supported configuration fields per vehicle

- `modelPath`: URL path relative to `public/` (e.g. `"/models/vehicles/porsche-911.glb"`)
- `scale`: `[x, y, z]` uniform or axis scale
- `rotation`: `[x, y, z]` Euler offset in radians to align the model forward along `+Z`
- `positionOffset`: `[x, y, z]` offset in chassis local space
- `wheelMeshNames`: Optional mapping (`frontLeft`, `frontRight`, `rearLeft`, `rearRight`) of child mesh names inside the GLB for automatic wheel spinning and front-wheel steering
- `wheelPositions`: Physics wheel attachment coordinates relative to chassis center
- `chassisDimensions`: `[width, height, length]` for the simplified Rapier physics collider

If a configured `modelPath` is omitted or the file is not present yet, SIXT City seamlessly falls back to its built-in high-craft procedural vehicle geometry without blocking startup.
