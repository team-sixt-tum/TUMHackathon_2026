/* ?webgpu: node-material version of world/munich/buildingMaterial (procedural facades from the
 * `wuv` attribute). The GLSL onBeforeCompile patch is ported 1:1 to WGSL; keep both in sync. */
import * as GPU from 'three/webgpu';
import * as TSL_ from 'three/tsl';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TSL = TSL_ as any;

// returns diffuse rgb + window mask; the emissive goes to the private facadeEmissive (read by facadeEmissiveGet)
const FACADE_STATE_WGSL = 'var<private> facadeEmissive: vec3f;';
const FACADE_WGSL = /* wgsl */ `
fn facade(wuv: vec4f, base: vec3f, fwIn: vec2f) -> vec4f {
  var diffuse = base;
  var winMask = 0.0;
  var gtaEmissive = vec3f(0.0);
  let fw = fwIn;
  if (wuv.w > 7.5) {
    let cell = floor(wuv.xy);
    let f = fract(wuv.xy);
    let rnd = fract(sin(dot(cell + wuv.z * 3.7, vec2f(12.9898, 78.233))) * 43758.5453);
    var wallC = diffuse;
    let trimC = vec3f(0.96, 0.92, 0.94);
    let shadowStone = wallC * 0.82;
    if (cell.y < 0.5) {
      wallC = mix(wallC, vec3f(0.91, 0.84, 0.88), 0.35);
      let course = 1.0 - smoothstep(0.03, 0.08 + fw.y * 4.0, abs(fract(f.y * 5.0) - 0.5));
      wallC = wallC * (1.0 - 0.09 * course);
    }
    let band = 1.0 - smoothstep(0.02, 0.055 + fw.y, f.y);
    wallC = mix(wallC, shadowStone, band * 0.78);
    let topBand = smoothstep(0.94 - fw.y, 0.96, f.y);
    wallC = mix(wallC, trimC, topBand * 0.55);
    if (cell.y > 1.5 && f.y > 0.86 && f.y < 0.96) {
      let fx = fract(f.x * 5.0);
      let fy = (f.y - 0.86) / 0.10;
      let dMini = length(vec2f((fx - 0.5) * 2.0, max(0.0, fy - 0.35) * 1.6));
      let miniShadow = 1.0 - smoothstep(0.72, 0.95, dMini);
      wallC = mix(wallC, shadowStone * 0.84, miniShadow * 0.65);
    }
    var m = 0.0;
    var frame = 0.0;
    var mull = 0.0;
    if (cell.y < 0.5) {
      let hw = 0.31; let wBot = 0.04; let wTop = 0.86;
      let spring = wTop - hw * 0.95;
      let dx = abs(f.x - 0.5) / hw;
      let dy = max(0.0, f.y - spring) / (hw * 0.95);
      let dist = select(dx, length(vec2f(dx, dy)), f.y > spring);
      let inH = smoothstep(wBot - fw.y, wBot + fw.y, f.y) * (1.0 - smoothstep(wTop - fw.y, wTop + fw.y, f.y));
      m = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, dist)) * inH;
      let oDx = abs(f.x - 0.5) / (hw + 0.065);
      let oDy = max(0.0, f.y - spring) / (hw * 0.95 + 0.065);
      let oDist = select(oDx, length(vec2f(oDx, oDy)), f.y > spring);
      let oInH = smoothstep(wBot - fw.y, wBot + fw.y, f.y) * (1.0 - smoothstep(wTop + 0.065 - fw.y, wTop + 0.065 + fw.y, f.y));
      frame = clamp((1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, oDist)) * oInH - m, 0.0, 1.0);
      mull = 1.0 - smoothstep(0.012, 0.012 + fw.x, abs(f.x - 0.5));
    } else if (cell.y < 1.5) {
      let hw = 0.34; let wBot = 0.14; let wTop = 0.87;
      let spring = wTop - hw * 0.88;
      let dx = abs(f.x - 0.5) / hw;
      let dy = max(0.0, f.y - spring) / (hw * 0.88);
      let dist = select(dx, length(vec2f(dx, dy)), f.y > spring);
      let inH = smoothstep(wBot - fw.y, wBot + fw.y, f.y) * (1.0 - smoothstep(wTop - fw.y, wTop + fw.y, f.y));
      let bigArch = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, dist)) * inH;
      let oDx = abs(f.x - 0.5) / (hw + 0.06);
      let oDy = max(0.0, f.y - spring) / (hw * 0.88 + 0.06);
      let oDist = select(oDx, length(vec2f(oDx, oDy)), f.y > spring);
      let oInH = smoothstep(wBot - 0.03 - fw.y, wBot - 0.03 + fw.y, f.y) * (1.0 - smoothstep(wTop + 0.06 - fw.y, wTop + 0.06 + fw.y, f.y));
      let bigOuter = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, oDist)) * oInH;
      let subX = abs(abs(f.x - 0.5) - 0.145) / 0.115;
      let subTop = 0.72;
      let subSpring = subTop - 0.12;
      let subDy = max(0.0, f.y - subSpring) / 0.12;
      let subDist = select(subX, length(vec2f(subX, subDy)), f.y > subSpring);
      let subH = smoothstep(wBot + 0.02 - fw.y, wBot + 0.02 + fw.y, f.y) * (1.0 - smoothstep(subTop - fw.y, subTop + fw.y, f.y));
      let twins = (1.0 - smoothstep(1.0 - fw.x * 3.0, 1.0 + fw.x * 3.0, subDist)) * subH;
      let ocDist = length(vec2f((f.x - 0.5) / 0.075, (f.y - 0.76) / 0.065));
      let oculus = 1.0 - smoothstep(0.85, 1.15, ocDist);
      m = max(twins, oculus * 0.85);
      wallC = mix(wallC, shadowStone * 0.95, clamp(bigArch - m, 0.0, 1.0) * 0.65);
      frame = clamp(bigOuter - bigArch, 0.0, 1.0);
      mull = 1.0 - smoothstep(0.008, 0.008 + fw.y, abs(f.y - 0.44));
    } else {
      let subX = abs(abs(f.x - 0.5) - 0.125) / 0.092;
      let wBot = 0.18; let wTop = 0.74;
      let spring = wTop - 0.115;
      let subDy = max(0.0, f.y - spring) / 0.115;
      let subDist = select(subX, length(vec2f(subX, subDy)), f.y > spring);
      let inH = smoothstep(wBot - fw.y, wBot + fw.y, f.y) * (1.0 - smoothstep(wTop - fw.y, wTop + fw.y, f.y));
      m = (1.0 - smoothstep(1.0 - fw.x * 3.2, 1.0 + fw.x * 3.2, subDist)) * inH;
      let fX = abs(f.x - 0.5) / 0.27;
      let fIn = (1.0 - smoothstep(0.95, 1.05, fX)) * smoothstep(wBot - 0.04, wBot, f.y) * (1.0 - smoothstep(wTop + 0.02, wTop + 0.06, f.y));
      frame = clamp(fIn - m, 0.0, 1.0) * 0.45;
      mull = 1.0 - smoothstep(0.008, 0.008 + fw.y, abs(f.y - 0.48));
    }
    wallC = mix(wallC, trimC, frame);
    let lit = step(0.84, rnd);
    var glass = select(mix(vec3f(0.14, 0.16, 0.22), vec3f(0.76, 0.64, 0.46), lit), vec3f(0.10, 0.11, 0.15), cell.y < 0.5);
    glass = mix(glass, vec3f(0.82, 0.80, 0.76), mull * 0.65);
    diffuse = mix(wallC, glass, m);
    winMask = m * (1.0 - mull) * select(0.82, 0.35, cell.y < 0.5);
    gtaEmissive += vec3f(0.95, 0.74, 0.46) * m * (1.0 - mull) * lit * 0.28;
  } else if (wuv.w > 4.5) {
    let cell = floor(wuv.xy);
    let f = fract(wuv.xy);
    let rnd = fract(sin(dot(cell + wuv.z * 3.7, vec2f(12.9898, 78.233))) * 43758.5453);
    let isKlenze = wuv.w < 5.5;
    let isBsb = wuv.w > 6.5;
    let ground = select(cell.y < 0.5, cell.y < 1.0, isBsb);
    let archedWin = ground || !isKlenze;
    var wallC = diffuse;
    var trimC = mix(wallC * 1.10 + 0.04, vec3f(0.93, 0.90, 0.84), 0.55);
    if (isBsb) {
      wallC = select(vec3f(0.64, 0.38, 0.30), vec3f(0.86, 0.79, 0.67), ground);
      trimC = vec3f(0.92, 0.88, 0.80);
    } else if (ground) {
      wallC = mix(wallC * 0.95, vec3f(0.86, 0.83, 0.78), 0.50);
    }
    if (ground) {
      let course = 1.0 - smoothstep(0.03, 0.08 + fw.y * 4.0, abs(fract(f.y * 5.0) - 0.5));
      wallC = wallC * (1.0 - 0.12 * course);
    } else if (isBsb) {
      let brick = 1.0 - smoothstep(0.05, 0.14 + fw.y * 8.0, abs(fract(f.y * 11.0) - 0.5));
      wallC = wallC * (1.0 - 0.045 * brick);
    }
    let band = 1.0 - smoothstep(0.025, 0.065 + fw.y, f.y);
    wallC = mix(wallC, trimC * 0.84, band * select(0.45, 0.85, cell.y < 1.5));
    if (!isKlenze && !ground && f.y > 0.90) {
      let dentil = smoothstep(0.35, 0.5, abs(fract(f.x * 4.0) - 0.5));
      wallC = wallC * (1.0 - 0.14 * dentil);
    }
    let winW = select(select(0.21, 0.23, isBsb), 0.24, ground);
    let winBot = select(0.19, 0.08, ground);
    let winTop = select(0.81, 0.82, ground);
    var m = 0.0;
    var frame = 0.0;
    if (archedWin) {
      let spring = winTop - winW * 0.92;
      let dx = abs(f.x - 0.5) / winW;
      let dy = max(0.0, f.y - spring) / (winW * 0.92);
      let archDist = select(dx, length(vec2f(dx, dy)), f.y > spring);
      let inH = smoothstep(winBot - fw.y, winBot + fw.y, f.y) * (1.0 - smoothstep(winTop - fw.y, winTop + fw.y, f.y));
      m = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, archDist)) * inH;
      let oDx = abs(f.x - 0.5) / (winW + 0.065);
      let oDy = max(0.0, f.y - spring) / (winW * 0.92 + 0.065);
      let oDist = select(oDx, length(vec2f(oDx, oDy)), f.y > spring);
      let oInH = smoothstep(winBot - 0.035 - fw.y, winBot - 0.035 + fw.y, f.y) * (1.0 - smoothstep(winTop + 0.065 - fw.y, winTop + 0.065 + fw.y, f.y));
      let outerM = (1.0 - smoothstep(1.0 - fw.x * 2.5, 1.0 + fw.x * 2.5, oDist)) * oInH;
      frame = clamp(outerM - m, 0.0, 1.0);
    } else {
      let lo = vec2f(0.5 - winW, winBot);
      let hi = vec2f(0.5 + winW, winTop);
      let a = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
      m = a.x * a.y;
      let lo2 = lo - vec2f(0.055, 0.035);
      let hi2 = hi + vec2f(0.055, 0.085);
      let a2 = smoothstep(lo2 - fw, lo2 + fw, f) * (1.0 - smoothstep(hi2 - fw, hi2 + fw, f));
      frame = clamp(a2.x * a2.y - m, 0.0, 1.0);
    }
    wallC = mix(wallC, trimC, frame * select(0.78, 0.92, isBsb));
    var mull = 1.0 - smoothstep(0.009, 0.009 + fw.x, abs(f.x - 0.5));
    mull = max(mull, 1.0 - smoothstep(0.009, 0.009 + fw.y, abs(f.y - 0.56)));
    let lit = step(0.82, rnd);
    let warmInterior = vec3f(0.95, 0.75, 0.48);
    var glass = select(mix(vec3f(0.15, 0.19, 0.26), warmInterior * 0.78, lit), mix(vec3f(0.11, 0.13, 0.17), warmInterior * 0.65, step(0.74, rnd)), ground);
    let mullCol = select(vec3f(0.86, 0.84, 0.80), vec3f(0.24, 0.29, 0.27), isBsb);
    glass = mix(glass, mullCol, mull * 0.82);
    diffuse = mix(wallC, glass, m);
    winMask = m * (1.0 - mull) * select(0.88, 0.45, ground);
    gtaEmissive += warmInterior * m * (1.0 - mull) * select(lit * 0.28, step(0.74, rnd) * 0.26, ground);
  } else if (wuv.w > 3.5) {
    let f = fract(wuv.xy);
    var inside = 0.0;
    let arches = array<vec3f, 3>(vec3f(0.5, 0.115, 0.60), vec3f(0.24, 0.07, 0.40), vec3f(0.76, 0.07, 0.40));
    for (var i = 0; i < 3; i++) {
      let ar = arches[i];
      let dx = abs(f.x - ar.x) / ar.y;
      let top = ar.z - 0.13;
      let dy = max(0.0, f.y - top) / 0.13;
      if (dx < 1.0 && f.y < ar.z && dx * dx + dy * dy < 1.0) { inside = 1.0; }
    }
    let cornice = step(0.74, f.y) * (1.0 - step(0.78, f.y));
    diffuse = mix(diffuse * (1.0 - 0.18 * cornice), vec3f(0.04, 0.03, 0.05), inside);
  } else if (wuv.w > 0.5) {
    let cell = floor(wuv.xy);
    let f = fract(wuv.xy);
    var rnd = fract(sin(dot(cell + wuv.z * 3.7, vec2f(12.9898, 78.233))) * 43758.5453);
    let rndB = fract(wuv.z * 7.31);
    let church = wuv.w > 2.5;
    let ground = (wuv.w > 1.5) && !church && cell.y < 0.5;
    var lo = select(vec2f(0.28 - rndB * 0.05, 0.20), vec2f(0.06, 0.09), ground);
    var hi = select(vec2f(0.72 + rndB * 0.05, 0.80), vec2f(0.94, 0.78), ground);
    if (church) { lo = vec2f(0.41, 0.30); hi = vec2f(0.59, 0.80); rnd = 0.0; }
    let a = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
    let m = a.x * a.y;
    let lo2 = lo - vec2f(0.05, 0.035);
    let hi2 = hi + vec2f(0.05, 0.06);
    let a2 = smoothstep(lo2 - fw, lo2 + fw, f) * (1.0 - smoothstep(hi2 - fw, hi2 + fw, f));
    let frame = clamp(a2.x * a2.y - m, 0.0, 1.0);
    var wallC = diffuse;
    let band = 1.0 - smoothstep(0.02, 0.05 + fw.y, f.y);
    if (!church) {
      wallC = wallC * (1.0 - 0.12 * band);
      if (cell.y < 0.5) { wallC = wallC * select(0.93, 0.82, wuv.w > 1.5); }
    }
    wallC = mix(wallC, wallC * 1.10 + 0.05, frame * select(1.0, 0.3, ground));
    if (!church && ground && rndB > 0.88) {
      let accentCol = select(vec3f(0.24, 0.86, 0.96), vec3f(1.0, 0.42, 0.12), rndB > 0.94);
      let neonBar = 1.0 - smoothstep(0.012, 0.042 + fw.y, abs(f.y - 0.87));
      gtaEmissive += accentCol * neonBar * 0.58;
    }
    var mull = 0.0;
    if (!church && !ground) {
      mull = 1.0 - smoothstep(0.008, 0.008 + fw.x, abs(f.x - 0.5));
      mull = max(mull, 1.0 - smoothstep(0.008, 0.008 + fw.y, abs(f.y - 0.62)));
    } else if (ground) {
      mull = 1.0 - smoothstep(0.012, 0.012 + fw.x, abs(fract(f.x * 2.0) - 0.5) * 0.5);
    }
    let lit = step(0.81, rnd);
    let warmWin = vec3f(0.98, 0.78, 0.50);
    var glass = mix(vec3f(0.16, 0.20, 0.27), warmWin * 0.78, lit);
    if (ground) {
      let shopLit = step(0.68, rnd);
      glass = mix(vec3f(0.11, 0.13, 0.18), warmWin * 0.82, shopLit);
      gtaEmissive += warmWin * m * (1.0 - mull) * shopLit * 0.34;
    } else if (!church) {
      gtaEmissive += warmWin * m * (1.0 - mull) * lit * 0.28;
    }
    glass = mix(glass, vec3f(0.86, 0.85, 0.81), mull * 0.80);
    diffuse = mix(wallC, glass, m);
    winMask = m * (1.0 - mull) * (1.0 - lit * 0.45);
  }
  facadeEmissive = gtaEmissive;
  return vec4f(diffuse, winMask);
}
`;

export function createFacadeNodeMaterial(): GPU.MeshStandardNodeMaterial {
  const mat = new GPU.MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0, side: GPU.FrontSide });
  mat.shadowSide = GPU.DoubleSide;
  const state = TSL.code(FACADE_STATE_WGSL);
  const facade = TSL.wgslFn(FACADE_WGSL, [state]);
  const facadeEmissiveGet = TSL.wgslFn('fn facadeEmissiveGet() -> vec3f { return facadeEmissive; }', [state]);
  const wuv = TSL.attribute('wuv', 'vec4');
  // derivatives outside the facade function: WGSL only allows them in uniform control flow
  const fw = TSL.fwidth(wuv.xy).mul(1.1).add(1e-4);
  const base = TSL.vertexColor().rgb.mul(TSL.materialColor.rgb);
  const res = facade({ wuv, base, fwIn: fw }).toVar();
  mat.colorNode = TSL.vec4(res.rgb, 1.0);
  mat.roughnessNode = TSL.mix(TSL.materialRoughness, 0.1, res.a);
  mat.metalnessNode = TSL.mix(TSL.materialMetalness, 0.85, res.a);
  // evaluated after colorNode (diffuse setup comes before the emissive in the node material)
  mat.emissiveNode = facadeEmissiveGet();
  return mat;
}
