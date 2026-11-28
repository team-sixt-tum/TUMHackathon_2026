import * as THREE from 'three';
import { USE_WEBGPU } from '../../engine/renderBackend';
import { createFacadeNodeMaterial } from '../../engine/webgpu/facadeNode';

/**
 * Building material: vertex colours plus procedural facades driven by the `wuv` attribute
 * (x = bay, y = floor, z = per-building seed, w = facade kind).
 * Kinds:
 *  0 plain, 1 windows, 2 windows + shop front, 3 church (tall narrow windows), 4 city gate (arches),
 *  5 Ludwigstraße South (Leo von Klenze Renaissance palais: rusticated arched base + pedimented windows),
 *  6 Ludwigstraße Mid/North (Friedrich von Gärtner Rundbogenstil: rusticated base + round-arched windows + Bogenfries),
 *  7 Bayerische Staatsbibliothek (two-tone: warm buff rusticated stone base + terracotta-brick upper Rundbogenstil),
 *  8 LMU Hauptgebäude & Georgianum (exact 3-story Gärtner Rundbogenstil: deep ground arcades, tall piano-nobile bifora arches, paired upper twin arches + Bogenfries).
 */
export function createBuildingMaterial(): THREE.MeshStandardMaterial {
  // ?webgpu: node materials ignore onBeforeCompile, the same facades as a WGSL node
  if (USE_WEBGPU) return createFacadeNodeMaterial() as unknown as THREE.MeshStandardMaterial;
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
    // front faces only: neighbouring buildings share party walls, and their back faces
    // would z-fight with the visible facade (walls are wound outward, roofs upward)
    side: THREE.FrontSide,
  });
  mat.shadowSide = THREE.DoubleSide;
  // measurement only (?nofacade): plain walls, as the ?webgpu path renders them
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('nofacade')) return mat;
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
        vec3 gtaEmissive = vec3(0.0);
        if (vWuv.w > 7.5) {
          // Exact LMU Hauptgebäude & Georgianum (3-story Gärtner Rundbogenstil matching Geschwister-Scholl-Platz)
          vec2 cell = floor(vWuv.xy);
          vec2 f = fract(vWuv.xy);
          vec2 fw = fwidth(vWuv.xy) * 1.1 + 1e-4;
          float rnd = fract(sin(dot(cell + vWuv.z * 3.7, vec2(12.9898, 78.233))) * 43758.5453);

          vec3 wallC = diffuseColor.rgb;
          vec3 trimC = vec3(0.96, 0.92, 0.94);
          vec3 shadowStone = wallC * 0.82;

          // Subtle ashlar rustication on ground story (cell.y == 0)
          if (cell.y < 0.5) {
            wallC = mix(wallC, vec3(0.91, 0.84, 0.88), 0.35);
            float course = 1.0 - smoothstep(0.03, 0.08 + fw.y * 4.0, abs(fract(f.y * 5.0) - 0.5));
            wallC *= 1.0 - 0.09 * course;
          }

          // Prominent crisp horizontal Gurtgesims belt courses separating the 3 stories
          float band = 1.0 - smoothstep(0.02, 0.055 + fw.y, f.y);
          wallC = mix(wallC, shadowStone, band * 0.78);
          float topBand = smoothstep(0.94 - fw.y, 0.96, f.y);
          wallC = mix(wallC, trimC, topBand * 0.55);

          // Iconic Gärtner Bogenfries (row of mini round arches directly beneath the eaves on top floor)
          if (cell.y > 1.5 && f.y > 0.86 && f.y < 0.96) {
            float fx = fract(f.x * 5.0);
            float fy = (f.y - 0.86) / 0.10;
            float dMini = length(vec2((fx - 0.5) * 2.0, max(0.0, fy - 0.35) * 1.6));
            float miniShadow = 1.0 - smoothstep(0.72, 0.95, dMini);
            wallC = mix(wallC, shadowStone * 0.84, miniShadow * 0.65);
          }

          float m = 0.0;
          float frame = 0.0;
          float mull = 0.0;

          if (cell.y < 0.5) {
            // Ground floor: tall dark monumental semicircular arcade archways
            float hw = 0.31;
            float wBot = 0.04;
            float wTop = 0.86;
            float spring = wTop - hw * 0.95;
            float dx = abs(f.x - 0.5) / hw;
            float dy = max(0.0, f.y - spring) / (hw * 0.95);
            float dist = (f.y > spring) ? length(vec2(dx, dy)) : dx;
            float inH = smoothstep(wBot - fw.y, wBot + fw.y, f.y) * (1.0 - smoothstep(wTop - fw.y, wTop + fw.y, f.y));
            m = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, dist)) * inH;

            float oDx = abs(f.x - 0.5) / (hw + 0.065);
            float oDy = max(0.0, f.y - spring) / (hw * 0.95 + 0.065);
            float oDist = (f.y > spring) ? length(vec2(oDx, oDy)) : oDx;
            float oInH = smoothstep(wBot - fw.y, wBot + fw.y, f.y) * (1.0 - smoothstep(wTop + 0.065 - fw.y, wTop + 0.065 + fw.y, f.y));
            frame = clamp((1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, oDist)) * oInH - m, 0.0, 1.0);
            mull = 1.0 - smoothstep(0.012, 0.012 + fw.x, abs(f.x - 0.5));
          } else if (cell.y < 1.5) {
            // Piano Nobile (middle floor): grand paired/tripled Bifora arches inside a tall relieving arch!
            float hw = 0.34;
            float wBot = 0.14;
            float wTop = 0.87;
            float spring = wTop - hw * 0.88;
            float dx = abs(f.x - 0.5) / hw;
            float dy = max(0.0, f.y - spring) / (hw * 0.88);
            float dist = (f.y > spring) ? length(vec2(dx, dy)) : dx;
            float inH = smoothstep(wBot - fw.y, wBot + fw.y, f.y) * (1.0 - smoothstep(wTop - fw.y, wTop + fw.y, f.y));
            float bigArch = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, dist)) * inH;

            // Stone relieving arch surround around the big arch
            float oDx = abs(f.x - 0.5) / (hw + 0.06);
            float oDy = max(0.0, f.y - spring) / (hw * 0.88 + 0.06);
            float oDist = (f.y > spring) ? length(vec2(oDx, oDy)) : oDx;
            float oInH = smoothstep(wBot - 0.03 - fw.y, wBot - 0.03 + fw.y, f.y) * (1.0 - smoothstep(wTop + 0.06 - fw.y, wTop + 0.06 + fw.y, f.y));
            float bigOuter = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, oDist)) * oInH;

            // Two slender arched sub-lights separated by a central ivory colonnette
            float subX = abs(abs(f.x - 0.5) - 0.145) / 0.115;
            float subTop = 0.72;
            float subSpring = subTop - 0.12;
            float subDy = max(0.0, f.y - subSpring) / 0.12;
            float subDist = (f.y > subSpring) ? length(vec2(subX, subDy)) : subX;
            float subH = smoothstep(wBot + 0.02 - fw.y, wBot + 0.02 + fw.y, f.y) * (1.0 - smoothstep(subTop - fw.y, subTop + fw.y, f.y));
            float twins = (1.0 - smoothstep(1.0 - fw.x * 3.0, 1.0 + fw.x * 3.0, subDist)) * subH;

            // Small decorative circular oculus rosette in the spandrel above the twin arches
            float ocDist = length(vec2((f.x - 0.5) / 0.075, (f.y - 0.76) / 0.065));
            float oculus = 1.0 - smoothstep(0.85, 1.15, ocDist);

            m = max(twins, oculus * 0.85);
            // Recessed spandrel tone inside big relieving arch
            wallC = mix(wallC, shadowStone * 0.95, clamp(bigArch - m, 0.0, 1.0) * 0.65);
            frame = clamp(bigOuter - bigArch, 0.0, 1.0);
            mull = 1.0 - smoothstep(0.008, 0.008 + fw.y, abs(f.y - 0.44));
          } else {
            // Top floor: iconic LMU paired twin narrow dark round-arched windows (Zwillings-Rundbogenfenster)!
            float subX = abs(abs(f.x - 0.5) - 0.125) / 0.092;
            float wBot = 0.18;
            float wTop = 0.74;
            float spring = wTop - 0.115;
            float subDy = max(0.0, f.y - spring) / 0.115;
            float subDist = (f.y > spring) ? length(vec2(subX, subDy)) : subX;
            float inH = smoothstep(wBot - fw.y, wBot + fw.y, f.y) * (1.0 - smoothstep(wTop - fw.y, wTop + fw.y, f.y));
            m = (1.0 - smoothstep(1.0 - fw.x * 3.2, 1.0 + fw.x * 3.2, subDist)) * inH;

            // Subtle stone frame around the pair
            float fX = abs(f.x - 0.5) / 0.27;
            float fIn = (1.0 - smoothstep(0.95, 1.05, fX)) * smoothstep(wBot - 0.04, wBot, f.y) * (1.0 - smoothstep(wTop + 0.02, wTop + 0.06, f.y));
            frame = clamp(fIn - m, 0.0, 1.0) * 0.45;
            mull = 1.0 - smoothstep(0.008, 0.008 + fw.y, abs(f.y - 0.48));
          }

          wallC = mix(wallC, trimC, frame);
          float lit = step(0.84, rnd);
          vec3 glass = (cell.y < 0.5)
            ? vec3(0.10, 0.11, 0.15)
            : mix(vec3(0.14, 0.16, 0.22), vec3(0.76, 0.64, 0.46), lit);
          glass = mix(glass, vec3(0.82, 0.80, 0.76), mull * 0.65);

          diffuseColor.rgb = mix(wallC, glass, m);
          winMask = m * (1.0 - mull) * (cell.y < 0.5 ? 0.35 : 0.82);
          gtaEmissive += vec3(0.95, 0.74, 0.46) * m * (1.0 - mull) * lit * 0.28;
        } else if (vWuv.w > 4.5) {
          // Royal Ludwigstraße facades: crisp stone & glass catching the sunset sky naturally
          vec2 cell = floor(vWuv.xy);
          vec2 f = fract(vWuv.xy);
          vec2 fw = fwidth(vWuv.xy) * 1.1 + 1e-4;
          float rnd = fract(sin(dot(cell + vWuv.z * 3.7, vec2(12.9898, 78.233))) * 43758.5453);
          bool isKlenze = vWuv.w < 5.5;
          bool isBsb = vWuv.w > 6.5;
          bool ground = isBsb ? (cell.y < 1.0) : (cell.y < 0.5);
          bool archedWin = ground || !isKlenze;

          vec3 wallC = diffuseColor.rgb;
          vec3 trimC = mix(wallC * 1.10 + 0.04, vec3(0.93, 0.90, 0.84), 0.55);
          if (isBsb) {
            wallC = ground ? vec3(0.86, 0.79, 0.67) : vec3(0.64, 0.38, 0.30);
            trimC = vec3(0.92, 0.88, 0.80);
          } else if (ground) {
            wallC = mix(wallC * 0.95, vec3(0.86, 0.83, 0.78), 0.50);
          }

          if (ground) {
            float course = 1.0 - smoothstep(0.03, 0.08 + fw.y * 4.0, abs(fract(f.y * 5.0) - 0.5));
            wallC *= 1.0 - 0.12 * course;
          } else if (isBsb) {
            float brick = 1.0 - smoothstep(0.05, 0.14 + fw.y * 8.0, abs(fract(f.y * 11.0) - 0.5));
            wallC *= 1.0 - 0.045 * brick;
          }

          float band = 1.0 - smoothstep(0.025, 0.065 + fw.y, f.y);
          wallC = mix(wallC, trimC * 0.84, band * (cell.y < 1.5 ? 0.85 : 0.45));

          if (!isKlenze && !ground && f.y > 0.90) {
            float dentil = smoothstep(0.35, 0.5, abs(fract(f.x * 4.0) - 0.5));
            wallC *= 1.0 - 0.14 * dentil;
          }

          float winW = ground ? 0.24 : (isBsb ? 0.23 : 0.21);
          float winBot = ground ? 0.08 : 0.19;
          float winTop = ground ? 0.82 : 0.81;
          float m = 0.0;
          float frame = 0.0;

          if (archedWin) {
            float spring = winTop - winW * 0.92;
            float dx = abs(f.x - 0.5) / winW;
            float dy = max(0.0, f.y - spring) / (winW * 0.92);
            float archDist = (f.y > spring) ? length(vec2(dx, dy)) : dx;
            float inH = smoothstep(winBot - fw.y, winBot + fw.y, f.y) * (1.0 - smoothstep(winTop - fw.y, winTop + fw.y, f.y));
            m = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, archDist)) * inH;

            float oDx = abs(f.x - 0.5) / (winW + 0.065);
            float oDy = max(0.0, f.y - spring) / (winW * 0.92 + 0.065);
            float oDist = (f.y > spring) ? length(vec2(oDx, oDy)) : oDx;
            float oInH = smoothstep(winBot - 0.035 - fw.y, winBot - 0.035 + fw.y, f.y) * (1.0 - smoothstep(winTop + 0.065 - fw.y, winTop + 0.065 + fw.y, f.y));
            float outerM = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, oDist)) * oInH;
            frame = clamp(outerM - m, 0.0, 1.0);
          } else {
            vec2 lo = vec2(0.5 - winW, winBot);
            vec2 hi = vec2(0.5 + winW, winTop);
            vec2 a = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
            m = a.x * a.y;
            vec2 lo2 = lo - vec2(0.055, 0.035), hi2 = hi + vec2(0.055, 0.085);
            vec2 a2 = smoothstep(lo2 - fw, lo2 + fw, f) * (1.0 - smoothstep(hi2 - fw, hi2 + fw, f));
            frame = clamp(a2.x * a2.y - m, 0.0, 1.0);
          }

          wallC = mix(wallC, trimC, frame * (isBsb ? 0.92 : 0.78));

          float mull = 1.0 - smoothstep(0.009, 0.009 + fw.x, abs(f.x - 0.5));
          mull = max(mull, 1.0 - smoothstep(0.009, 0.009 + fw.y, abs(f.y - 0.56)));
          float lit = step(0.82, rnd);
          vec3 warmInterior = vec3(0.95, 0.75, 0.48);
          vec3 glass = ground
            ? mix(vec3(0.11, 0.13, 0.17), warmInterior * 0.65, step(0.74, rnd))
            : mix(vec3(0.15, 0.19, 0.26), warmInterior * 0.78, lit);
          vec3 mullCol = isBsb ? vec3(0.24, 0.29, 0.27) : vec3(0.86, 0.84, 0.80);
          glass = mix(glass, mullCol, mull * 0.82);

          diffuseColor.rgb = mix(wallC, glass, m);
          winMask = m * (1.0 - mull) * (ground ? 0.45 : 0.88);
          gtaEmissive += warmInterior * m * (1.0 - mull) * (ground ? step(0.74, rnd) * 0.26 : lit * 0.28);
        } else if (vWuv.w > 3.5) {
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
          diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.18 * cornice), vec3(0.04, 0.03, 0.05), inside);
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
            wallC *= 1.0 - 0.12 * band;
            if (cell.y < 0.5) wallC *= (vWuv.w > 1.5) ? 0.82 : 0.93;
          }
          wallC = mix(wallC, wallC * 1.10 + 0.05, frame * (ground ? 0.3 : 1.0));

          // Rare, tasteful storefront sign accent on ~12% of retail ground floors (no disco!)
          if (!church && ground && rndB > 0.88) {
            vec3 accentCol = (rndB > 0.94) ? vec3(1.0, 0.42, 0.12) : vec3(0.24, 0.86, 0.96);
            float neonBar = 1.0 - smoothstep(0.012, 0.042 + fw.y, abs(f.y - 0.87));
            gtaEmissive += accentCol * neonBar * 0.58;
          }

          float mull = 0.0;
          if (!church && !ground) {
            mull = 1.0 - smoothstep(0.008, 0.008 + fw.x, abs(f.x - 0.5));
            mull = max(mull, 1.0 - smoothstep(0.008, 0.008 + fw.y, abs(f.y - 0.62)));
          } else if (ground) {
            mull = 1.0 - smoothstep(0.012, 0.012 + fw.x, abs(fract(f.x * 2.0) - 0.5) * 0.5);
          }
          float lit = step(0.81, rnd);
          vec3 warmWin = vec3(0.98, 0.78, 0.50);
          vec3 glass = mix(vec3(0.16, 0.20, 0.27), warmWin * 0.78, lit);
          if (ground) {
            float shopLit = step(0.68, rnd);
            glass = mix(vec3(0.11, 0.13, 0.18), warmWin * 0.82, shopLit);
            gtaEmissive += warmWin * m * (1.0 - mull) * shopLit * 0.34;
          } else if (!church) {
            gtaEmissive += warmWin * m * (1.0 - mull) * lit * 0.28;
          }
          glass = mix(glass, vec3(0.86, 0.85, 0.81), mull * 0.80);
          diffuseColor.rgb = mix(wallC, glass, m);
          winMask = m * (1.0 - mull) * (1.0 - lit * 0.45);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.10, winMask);'
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.85, winMask);'
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gtaEmissive;'
      );
  };
  return mat;
}
