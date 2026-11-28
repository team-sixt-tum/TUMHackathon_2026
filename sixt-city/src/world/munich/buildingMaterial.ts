import * as THREE from 'three';

/**
 * Building material: vertex colours plus procedural facades driven by the `wuv` attribute
 * (x = bay, y = floor, z = per-building seed, w = facade kind).
 * Kinds: 0 plain, 1 windows, 2 windows + shop front, 3 church (tall narrow windows), 4 city gate (arches).
 */
export function createBuildingMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
    // front faces only: neighbouring buildings share party walls, and their back faces
    // would z-fight with the visible facade (walls are wound outward, roofs upward)
    side: THREE.FrontSide,
  });
  mat.shadowSide = THREE.DoubleSide;
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', 'attribute vec4 wuv;\nvarying vec4 vWuv;\n#include <common>')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWuv = wuv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', 'varying vec4 vWuv;\n#include <common>')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float winMask = 0.0;
        if (vWuv.w > 3.5) {
          // city gate: one large and two small archways
          vec2 f = fract(vWuv.xy);
          float inside = 0.0;
          vec3 arches[3];
          arches[0] = vec3(0.5, 0.115, 0.60); arches[1] = vec3(0.24, 0.07, 0.40); arches[2] = vec3(0.76, 0.07, 0.40);
          for (int i = 0; i < 3; i++) {
            float dx = abs(f.x - arches[i].x) / arches[i].y;
            float top = arches[i].z - 0.13;
            float dy = max(0.0, f.y - top) / 0.13;
            if (dx < 1.0 && f.y < arches[i].z && dx * dx + dy * dy < 1.0) inside = 1.0;
          }
          float cornice = step(0.74, f.y) * (1.0 - step(0.78, f.y));
          diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.18 * cornice), vec3(0.035, 0.03, 0.03), inside);
        } else if (vWuv.w > 0.5) {
          vec2 cell = floor(vWuv.xy);
          vec2 f = fract(vWuv.xy);
          vec2 fw = fwidth(vWuv.xy) * 1.1 + 1e-4;
          float rnd = fract(sin(dot(cell + vWuv.z * 3.7, vec2(12.9898, 78.233))) * 43758.5453);
          float rndB = fract(vWuv.z * 7.31);
          bool church = vWuv.w > 2.5;
          bool ground = (vWuv.w > 1.5) && !church && cell.y < 0.5;
          vec2 lo = ground ? vec2(0.06, 0.09) : vec2(0.28 - rndB * 0.05, 0.20);
          vec2 hi = ground ? vec2(0.94, 0.78) : vec2(0.72 + rndB * 0.05, 0.80);
          if (church) { lo = vec2(0.41, 0.30); hi = vec2(0.59, 0.80); rnd = 0.0; }
          vec2 a = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
          float m = a.x * a.y;
          vec2 lo2 = lo - vec2(0.05, 0.035), hi2 = hi + vec2(0.05, 0.06);
          vec2 a2 = smoothstep(lo2 - fw, lo2 + fw, f) * (1.0 - smoothstep(hi2 - fw, hi2 + fw, f));
          float frame = clamp(a2.x * a2.y - m, 0.0, 1.0);
          vec3 wallC = diffuseColor.rgb;
          float band = 1.0 - smoothstep(0.02, 0.05 + fw.y, f.y);
          if (!church) {
            wallC *= 1.0 - 0.13 * band;
            if (cell.y < 0.5) wallC *= (vWuv.w > 1.5) ? 0.80 : 0.93;
          }
          wallC = mix(wallC, wallC * 1.10 + 0.05, frame * (ground ? 0.3 : 1.0));
          float mull = 0.0;
          if (!church && !ground) {
            mull = 1.0 - smoothstep(0.008, 0.008 + fw.x, abs(f.x - 0.5));
            mull = max(mull, 1.0 - smoothstep(0.008, 0.008 + fw.y, abs(f.y - 0.62)));
          } else if (ground) {
            mull = 1.0 - smoothstep(0.012, 0.012 + fw.x, abs(fract(f.x * 2.0) - 0.5) * 0.5);
          }
          vec3 glass = mix(vec3(0.20, 0.25, 0.31), vec3(0.62, 0.58, 0.48), step(0.70, rnd));
          if (ground) glass = mix(vec3(0.12, 0.14, 0.16), vec3(0.55, 0.42, 0.26), step(0.55, rnd) * 0.7);
          glass = mix(glass, vec3(0.85, 0.84, 0.80), mull * 0.8);
          diffuseColor.rgb = mix(wallC, glass, m);
          winMask = m * (1.0 - mull) * (1.0 - step(0.70, rnd) * 0.6);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.10, winMask);'
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.85, winMask);'
      );
  };
  return mat;
}
