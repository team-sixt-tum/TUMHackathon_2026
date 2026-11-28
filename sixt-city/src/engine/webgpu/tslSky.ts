/* TSL ports of the GLSL sky shaders (RendererManager SKY_FRAGMENT_SHADER, gtaLook GTA_SKY_FRAGMENT_SHADER)
 * and the GTA colour grade, for the WebGPURenderer path. Kept 1:1 with the GLSL versions.
 * Note: WGSL rejects smoothstep(a, b, x) with constant a >= b, those are written as 1 - smoothstep(b, a, x). */
import * as THREE from 'three/webgpu';
import * as TSL_ from 'three/tsl';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TSL = TSL_ as any;
const { Fn, vec2, vec3, vec4, float, If, mix, smoothstep, pow, exp, max, dot, normalize, fract, sin, floor, length, clamp, varying, positionLocal, modelWorldMatrix, uv } = TSL;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

const rsmooth = (hi: number, lo: number, x: N) => float(1).sub(smoothstep(lo, hi, x)); // smoothstep(hi, lo, x) with hi > lo

const hash = (p: N) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));
const noise = Fn(([pIn]: [N]) => {
  const p = vec2(pIn).toVar();
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(vec2(3.0).sub(f.mul(2.0)));
  return mix(
    mix(hash(i), hash(i.add(vec2(1.0, 0.0))), u.x),
    mix(hash(i.add(vec2(0.0, 1.0))), hash(i.add(vec2(1.0, 1.0))), u.x),
    u.y
  );
});
function fbm(pIn: N, octaves: number, offset: [number, number]): N {
  let v: N = float(0);
  let a = 0.5;
  let p: N = pIn;
  for (let i = 0; i < octaves; i++) {
    v = v.add(noise(p).mul(a));
    p = p.mul(2.02).add(vec2(offset[0], offset[1]));
    a *= 0.5;
  }
  return v;
}

/** vWorldDirection of the GLSL sky vertex shader */
const skyDirection = () => varying(normalize(modelWorldMatrix.mul(vec4(positionLocal, 1.0)).xyz));

const sunsetSky = Fn(([dirIn, sunIn, time]: [N, N, N]) => {
  const dir = normalize(dirIn).toVar();
  const sunD = normalize(sunIn).toVar();
  const h = max(dir.y, 0.0).toVar();

  const horizonApricot = vec3(1.0, 0.52, 0.28);
  const flamingoPink = vec3(0.96, 0.36, 0.52);
  const twilightViolet = vec3(0.42, 0.22, 0.56);
  const deepIndigo = vec3(0.09, 0.11, 0.28);

  const sunAzimuth = dot(normalize(dir.xz.add(vec2(0.0001))), normalize(sunD.xz));
  const warmSide = smoothstep(-0.6, 0.85, sunAzimuth).toVar();

  const horizonCol = mix(vec3(0.95, 0.44, 0.52), horizonApricot, warmSide).toVar();
  const midCol = mix(vec3(0.68, 0.3, 0.58), flamingoPink, warmSide);

  const col = mix(horizonCol, midCol, smoothstep(0.0, 0.17, h)).toVar();
  col.assign(mix(col, twilightViolet, smoothstep(0.15, 0.44, h)));
  col.assign(mix(col, deepIndigo, smoothstep(0.4, 0.9, h)));

  const horizonBand = exp(h.mul(-9.5));
  col.addAssign(mix(vec3(0.32, 0.12, 0.22), vec3(0.55, 0.24, 0.08), warmSide).mul(horizonBand).mul(0.72));

  const sunDot = max(dot(dir, sunD), 0.0).toVar();
  col.addAssign(vec3(1.0, 0.54, 0.22).mul(pow(sunDot, 3.5)).mul(0.58));
  col.addAssign(vec3(1.0, 0.78, 0.46).mul(pow(sunDot, 22.0)).mul(0.75));
  col.addAssign(vec3(1.3, 1.05, 0.72).mul(pow(sunDot, 160.0)).mul(0.9));

  const sunDisc = smoothstep(0.9978, 0.9992, sunDot);
  col.assign(mix(col, vec3(1.85, 1.45, 1.02), sunDisc));

  If(dir.y.greaterThan(0.015), () => {
    const cloudUv = dir.xz.div(dir.y.add(0.16)).mul(0.95).add(vec2(time.mul(0.0045), time.mul(-0.0022))).toVar();
    const c1 = fbm(cloudUv.mul(2.1), 5, [13.2, 7.1]);
    const c2 = fbm(cloudUv.mul(4.4).sub(vec2(time.mul(0.003), 0.0)), 5, [13.2, 7.1]).toVar();
    const cloudDensity = c1.mul(0.72).add(c2.mul(0.28));
    const cloudMask = smoothstep(0.48, 0.76, cloudDensity).mul(smoothstep(0.015, 0.16, dir.y)).mul(rsmooth(0.86, 0.22, dir.y));
    const cloudShadow = vec3(0.34, 0.2, 0.44);
    const cloudPink = vec3(0.98, 0.5, 0.56);
    const cloudGold = vec3(1.25, 0.8, 0.46);
    const cloudLit = mix(cloudPink, cloudGold, pow(sunDot, 1.4).mul(0.85).add(warmSide.mul(0.25)));
    const rim = smoothstep(0.45, 0.78, c2);
    const cloudCol = mix(cloudShadow, cloudLit, rim.mul(0.65).add(0.35));
    col.assign(mix(col, cloudCol, cloudMask.mul(0.66)));
  });

  If(dir.y.greaterThan(0.45), () => {
    const starGrid = floor(dir.xz.div(dir.y.add(0.01)).mul(140.0));
    const starVal = hash(starGrid).toVar();
    If(starVal.greaterThan(0.9965), () => {
      const twinkle = sin(time.mul(2.4).add(starVal.mul(100.0))).mul(0.4).add(0.6);
      col.addAssign(vec3(0.9, 0.92, 1.0).mul(smoothstep(0.45, 0.82, dir.y)).mul(twinkle).mul(0.55));
    });
  });

  If(dir.y.lessThan(0.0), () => {
    const oceanBounce = vec3(0.18, 0.22, 0.36);
    col.assign(mix(horizonCol.mul(0.78), oceanBounce, rsmooth(0.0, -0.22, dir.y)));
  });

  return col;
});

/** port of gtaLook.GTA_SKY_FRAGMENT_SHADER (Vice City / GTA VI sunset) */
const gtaSky = Fn(([dirIn, sunIn, time]: [N, N, N]) => {
  const dir = normalize(dirIn).toVar();
  const s = normalize(sunIn).toVar();
  const h = max(dir.y, 0.0).toVar();
  const sunDot = clamp(dot(dir, s), 0.0001, 1.0).toVar();
  const dirXZ = TSL.select(length(dir.xz).greaterThan(1e-4), normalize(dir.xz), vec2(1.0, 0.0));
  const sunXZ = normalize(s.xz).toVar();
  const toward = clamp(dot(dirXZ, sunXZ).mul(0.5).add(0.5), 0.0001, 1.0).toVar();

  const zenith = vec3(0.07, 0.03, 0.24);
  const deepPurple = vec3(0.36, 0.08, 0.62);
  const neonOrchid = vec3(0.86, 0.18, 0.64);
  const horizonCool = vec3(1.0, 0.34, 0.68);
  const horizonWarm = vec3(1.18, 0.44, 0.18);
  const horizon = mix(horizonCool, horizonWarm, pow(toward, 2.0)).toVar();

  const col = mix(horizon, neonOrchid, smoothstep(0.0, 0.18, h)).toVar();
  col.assign(mix(col, deepPurple, smoothstep(0.14, 0.44, h)));
  col.assign(mix(col, zenith, smoothstep(0.4, 0.88, h)));

  const horizonGlow = exp(h.mul(-9.5));
  col.addAssign(mix(vec3(0.42, 0.08, 0.36), vec3(0.75, 0.24, 0.06), pow(toward, 2.0)).mul(horizonGlow).mul(0.72));

  const sunRight = normalize(TSL.cross(vec3(0.0, 1.0, 0.0), s)).toVar();
  const sunUp = TSL.cross(s, sunRight).toVar();
  const rel = dir.sub(s.mul(dot(dir, s))).toVar();
  const rx = dot(rel, sunRight).toVar();
  const ry = dot(rel, sunUp).toVar();
  const rayAng = TSL.select(rx.mul(rx).add(ry.mul(ry)).greaterThan(1e-6), TSL.atan2(ry, rx), float(0.0)).toVar();
  const rayPattern = float(0.5).add(sin(rayAng.mul(10.0).add(time.mul(0.08))).mul(TSL.cos(rayAng.mul(6.0).sub(0.8))).mul(0.5));
  const rayMask = pow(sunDot, 2.0).mul(smoothstep(0.0, 0.06, h)).mul(float(1.0).sub(smoothstep(0.28, 0.68, h)));
  col.addAssign(vec3(1.15, 0.48, 0.62).mul(rayPattern).mul(rayMask).mul(0.36));

  col.addAssign(vec3(1.05, 0.26, 0.58).mul(pow(sunDot, 3.0)).mul(0.58));
  col.addAssign(vec3(1.15, 0.56, 0.24).mul(pow(sunDot, 14.0)).mul(0.88));
  col.addAssign(vec3(1.45, 0.84, 0.44).mul(pow(sunDot, 64.0)).mul(1.15));
  const sunDisc = smoothstep(0.9966, 0.9984, sunDot);
  const sunCore = mix(vec3(2.8, 1.25, 0.85), vec3(3.6, 2.55, 1.75), smoothstep(0.9978, 0.9993, sunDot));
  col.assign(mix(col, sunCore, sunDisc));

  If(dir.y.greaterThan(0.0), () => {
    const uvc = dir.xz.div(dir.y.add(0.13)).toVar();
    const wind = vec2(time.mul(0.006), time.mul(0.0022)).toVar();
    const d = fbm(uvc.mul(0.62).add(wind), 4, [17.1, 9.2]).toVar();
    const dl = fbm(uvc.add(sunXZ.mul(0.11)).mul(0.62).add(wind), 4, [17.1, 9.2]);
    const cov = smoothstep(0.46, 0.72, d).mul(smoothstep(0.0, 0.1, dir.y)).mul(float(1.0).sub(smoothstep(0.24, 0.86, dir.y))).toVar();
    const lit = clamp(d.sub(dl).mul(5.8).add(0.52), 0.0, 1.0);
    const shadowCol = vec3(0.26, 0.08, 0.44);
    const litCol = mix(vec3(1.08, 0.38, 0.74), vec3(1.38, 0.66, 0.32), clamp(pow(sunDot, 2.0).mul(0.9).add(pow(toward, 2.4).mul(0.45)), 0.0, 1.0));
    const cloud = mix(shadowCol, litCol, lit).toVar();
    const edge = smoothstep(0.44, 0.56, d).mul(float(1.0).sub(smoothstep(0.58, 0.72, d)));
    cloud.addAssign(vec3(1.45, 0.78, 0.56).mul(pow(sunDot, 5.0)).mul(edge).mul(1.85));
    col.assign(mix(col, cloud, cov.mul(0.92)));

    If(dir.y.greaterThan(0.32), () => {
      const starGrid = floor(dir.xz.div(dir.y.add(0.02)).mul(155.0));
      const sv = hash(starGrid).toVar();
      If(sv.greaterThan(0.9942), () => {
        const twinkle = sin(time.mul(3.0).add(sv.mul(140.0))).mul(0.45).add(0.55);
        const starCol = mix(vec3(1.1, 0.82, 1.05), vec3(0.75, 0.98, 1.2), fract(sv.mul(73.1)));
        col.addAssign(starCol.mul(smoothstep(0.32, 0.72, dir.y)).mul(twinkle).mul(float(1.0).sub(cov)));
      });
    });
  }).Else(() => {
    col.assign(mix(horizon.mul(0.88), vec3(0.2, 0.08, 0.32), smoothstep(0.0, 0.25, dir.y.negate())));
  });

  return clamp(col, vec3(0.0), vec3(4.2));
});

export interface SkyUniforms {
  uSunDir: { value: THREE.Vector3 };
  uTime: { value: number };
}

/** Sky colour node for the given atmosphere, driven by plain { value } uniforms (shared with the GLSL path) */
export function skyColorNode(kind: 'sunset' | 'daylight', uniforms: SkyUniforms): N {
  const sun = TSL.uniform(uniforms.uSunDir.value);
  const time = TSL.uniform(0);
  time.onFrameUpdate(() => uniforms.uTime.value);
  sun.onFrameUpdate(() => uniforms.uSunDir.value);
  const dir = skyDirection();
  return vec4(kind === 'daylight' ? gtaSky(dir, sun, time) : sunsetSky(dir, sun, time), 1.0);
}

export function createSkyNodeMaterial(kind: 'sunset' | 'daylight', uniforms: SkyUniforms, depthWrite: boolean): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite, fog: false });
  mat.colorNode = skyColorNode(kind, uniforms);
  return mat;
}

/** GtaGradeShader (applied after tone mapping, on sRGB values) */
export function gradeNode(input: N, u: { uContrast: number; uSaturation: number; uLift: THREE.Vector3; uGain: THREE.Vector3; uVignette: number }): N {
  return Fn(() => {
    const c = vec4(input).toVar();
    const col = c.rgb.toVar();
    const luma = vec3(0.2126, 0.7152, 0.0722);
    const l = dot(col, luma);
    col.assign(mix(vec3(l), col, u.uSaturation));
    col.assign(col.sub(0.5).mul(u.uContrast).add(0.5));
    const lum = dot(col, luma).toVar();
    col.addAssign(vec3(u.uLift).mul(float(1.0).sub(smoothstep(0.0, 0.55, lum))));
    col.mulAssign(mix(vec3(1.0), vec3(u.uGain), smoothstep(0.35, 1.0, lum)));
    const d = uv().sub(0.5).mul(vec2(1.15, 1.0));
    col.mulAssign(float(1.0).sub(smoothstep(0.3, 0.85, length(d).mul(1.3)).mul(u.uVignette)));
    return vec4(clamp(col, 0.0, 1.0), c.a);
  })();
}
