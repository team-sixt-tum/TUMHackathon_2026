import * as THREE from 'three';
import { createBuildingMaterial } from '../munich/buildingMaterial';

/**
 * Facade kinds added on top of the Munich building shader (wuv.w):
 *  9  terminal curtain wall: floor-to-ceiling blue-green glazing, slim white mullions, white fascia band
 * 10  multi-storey car park: open decks (dark slots) between white concrete spandrel bands
 * 11  hangar / cargo shed: vertical corrugated cladding with a few high clerestory windows
 * 12  Mallorcan house: whitewashed / marès wall with green persianes (shutters) and a terracotta course
 */
export const FACADE = { terminal: 9, parking: 10, hangar: 11, villa: 12 } as const;

const AIRPORT_BRANCH = `
        if (vWuv.w > 8.5) {
          vec2 cell = floor(vWuv.xy);
          vec2 f = fract(vWuv.xy);
          vec2 fw = fwidth(vWuv.xy) * 1.1 + 1e-4;
          float rnd = fract(sin(dot(cell + vWuv.z * 3.7, vec2(12.9898, 78.233))) * 43758.5453);
          vec3 wallC = diffuseColor.rgb;
          if (vWuv.w > 11.5) {
            // Mallorcan house: small deep windows framed by green shutters, terracotta string course
            float winX = 1.0 - smoothstep(0.17 - fw.x, 0.17 + fw.x, abs(f.x - 0.5));
            float winY = smoothstep(0.24 - fw.y, 0.24 + fw.y, f.y) * (1.0 - smoothstep(0.74 - fw.y, 0.74 + fw.y, f.y));
            float win = winX * winY;
            float shutX = (1.0 - smoothstep(0.31 - fw.x, 0.31 + fw.x, abs(f.x - 0.5))) - winX;
            float shut = clamp(shutX, 0.0, 1.0) * winY;
            float course = 1.0 - smoothstep(0.015, 0.04 + fw.y, abs(f.y - 0.04));
            vec3 shutterC = mix(vec3(0.13, 0.36, 0.24), vec3(0.20, 0.43, 0.30), rnd);
            vec3 c = mix(wallC, vec3(0.70, 0.40, 0.27), course * 0.75);
            c = mix(c, shutterC, shut * step(0.22, rnd));
            vec3 glass = vec3(0.10, 0.11, 0.13);
            float lit = step(0.86, rnd);
            gtaEmissive += vec3(0.98, 0.78, 0.5) * win * lit * 0.25;
            diffuseColor.rgb = mix(c, glass, win);
            winMask = win * 0.6;
          } else if (vWuv.w > 10.5) {
            // hangar: corrugated metal ribs + clerestory band near the top of the wall
            float ribs = 0.5 + 0.5 * sin(f.x * 6.2831 * 9.0);
            vec3 c = wallC * (0.9 + 0.1 * ribs);
            float clere = smoothstep(0.80 - fw.y, 0.80 + fw.y, f.y) * (1.0 - smoothstep(0.92 - fw.y, 0.92 + fw.y, f.y));
            float base = 1.0 - smoothstep(0.08, 0.1 + fw.y, f.y);
            c = mix(c, c * 0.72, base);
            diffuseColor.rgb = mix(c, vec3(0.18, 0.24, 0.30), clere * 0.85);
            winMask = clere * 0.7;
          } else if (vWuv.w > 9.5) {
            // car park: white spandrel band + deep open deck, columns every bay
            float band = 1.0 - smoothstep(0.36 - fw.y, 0.36 + fw.y, f.y);
            float col = 1.0 - smoothstep(0.045 - fw.x, 0.045 + fw.x, abs(f.x - 0.5) - 0.455);
            float open = (1.0 - band) * (1.0 - col);
            vec3 deck = vec3(0.07, 0.075, 0.085) + vec3(0.05) * smoothstep(0.85, 1.0, f.y);
            // a few parked cars glinting inside the decks
            float car = step(0.55, rnd) * smoothstep(0.36, 0.40, f.y) * (1.0 - smoothstep(0.58, 0.62, f.y)) * (1.0 - smoothstep(0.30, 0.34, abs(f.x - 0.5)));
            vec3 carC = mix(vec3(0.75, 0.75, 0.78), vec3(0.55, 0.12, 0.10), step(0.8, rnd));
            deck = mix(deck, carC * 0.55, car);
            // orange way-finding stripe on the spandrels of the ground deck
            float stripe = step(cell.y, 0.5) * (1.0 - smoothstep(0.02, 0.035 + fw.y, abs(f.y - 0.29)));
            vec3 c = mix(wallC, vec3(1.0, 0.37, 0.0), stripe);
            diffuseColor.rgb = mix(c, deck, open);
            winMask = 0.0;
          } else {
            // terminal: storey-high glazing in every bay between slim grey mullions, a solid white
            // spandrel / fascia band per storey and a visible interior (ceiling lights, shade)
            float fascia = smoothstep(0.80 - fw.y, 0.80 + fw.y, f.y);
            float sill = 1.0 - smoothstep(0.05 - fw.y, 0.05 + fw.y, f.y);
            float mullX = 1.0 - smoothstep(0.03, 0.03 + fw.x * 4.5, 0.5 - abs(fract(f.x * 3.0) - 0.5));
            float mullMain = 1.0 - smoothstep(0.035, 0.035 + fw.x * 1.5, 0.5 - abs(f.x - 0.5));
            float transom = 1.0 - smoothstep(0.01, 0.01 + fw.y * 1.5, abs(f.y - 0.36));
            float frame = clamp(mullX + mullMain + transom, 0.0, 1.0);
            float glassM = (1.0 - fascia) * (1.0 - sill) * (1.0 - frame);
            // interior: darker towards the floor, a warm strip of ceiling lights under the fascia
            vec3 inside = mix(vec3(0.06, 0.09, 0.11), vec3(0.16, 0.25, 0.29), smoothstep(0.05, 0.75, f.y));
            float ceiling = smoothstep(0.66, 0.74, f.y) * (1.0 - fascia);
            inside += vec3(0.55, 0.48, 0.36) * ceiling * (0.5 + 0.5 * rnd);
            // reflection of the sky in the upper panes
            inside = mix(inside, vec3(0.55, 0.70, 0.80), 0.22 * smoothstep(0.3, 0.8, f.y));
            gtaEmissive += vec3(0.95, 0.82, 0.62) * glassM * ceiling * 0.35;
            vec3 frameC = vec3(0.56, 0.58, 0.62);
            vec3 c = mix(wallC, frameC, clamp(frame * (1.0 - fascia) * (1.0 - sill), 0.0, 1.0));
            diffuseColor.rgb = mix(c, inside, glassM);
            // glass is glossy but not a mirror: whole curtain walls otherwise just reflect the sky
            winMask = glassM * 0.35;
          }
        } else`;

/**
 * Munich building material plus the airport / Mallorca facade kinds (9-12). The Munich shader is
 * reused as-is; the airport branch is spliced in front of its first facade branch.
 */
export function createAirportBuildingMaterial(): THREE.MeshStandardMaterial {
  const mat = createBuildingMaterial();
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, renderer) => {
    base.call(mat, sh, renderer);
    sh.fragmentShader = sh.fragmentShader.replace(
      'vec3 gtaEmissive = vec3(0.0);\n        if (vWuv.w > 7.5) {',
      `vec3 gtaEmissive = vec3(0.0);\n${AIRPORT_BRANCH} if (vWuv.w > 7.5) {`
    );
  };
  mat.customProgramCacheKey = () => 'airport-building-v2';
  return mat;
}
