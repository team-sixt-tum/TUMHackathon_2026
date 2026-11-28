import * as THREE from 'three';
import { Lensflare, LensflareElement } from 'three/examples/jsm/objects/Lensflare.js';

/**
 * "GTA V afternoon" look for the daylight atmosphere:
 * deep blue sky with warm horizon haze, big sun-lit cumulus clouds with silver linings,
 * high cirrus streaks, a hot sun disc that blooms, lens flare and a cinematic colour grade.
 */

/** Low golden-hour sun from the west-south-west, ~15 degrees high (north = -z, east = +x) */
export const GTA_SUN_DIRECTION = (() => {
  const el = THREE.MathUtils.degToRad(15);
  const az = THREE.MathUtils.degToRad(250);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
})();

/** Vice-City golden hour: warm orange sun, pink sky bounce, violet shadows */
export const GTA_LIGHTING = {
  exposure: 1.06,
  sunColor: '#ffb070',
  sunIntensity: 3.7,
  hemiSky: '#f3a98f',
  hemiGround: '#5a4677',
  hemiIntensity: 1.05,
  fog: '#e3b4a4',
};

export const GTA_SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uTime;
  varying vec3 vWorldDirection;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 6; i++) { v += a * noise(p); p = p * 2.02 + vec2(17.1, 9.2); a *= 0.5; }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDirection);
    vec3 s = normalize(uSunDir);
    float h = max(dir.y, 0.0);
    float sunDot = max(dot(dir, s), 0.0);
    float toward = dot(normalize(dir.xz + vec2(1e-4)), normalize(s.xz)) * 0.5 + 0.5;

    // saturated Los-Santos blue overhead, warm dusty haze on the horizon towards the sun
    // Vice-City sunset: deep blue zenith, lavender, flamingo pink and hot orange at the horizon
    vec3 zenith = vec3(0.12, 0.20, 0.55);
    vec3 mid = vec3(0.55, 0.42, 0.80);
    vec3 horizonCool = vec3(0.98, 0.52, 0.62);
    vec3 horizonWarm = vec3(1.00, 0.56, 0.26);
    vec3 horizon = mix(horizonCool, horizonWarm, pow(toward, 3.0));
    vec3 col = mix(horizon, mid, smoothstep(0.0, 0.30, h));
    col = mix(col, zenith, smoothstep(0.28, 0.95, h));
    col = mix(col, horizon * 1.04, exp(-h * 14.0) * 0.55);

    // sun glow + hot disc (blooms in post)
    col += vec3(1.0, 0.55, 0.25) * pow(sunDot, 4.0) * 0.45;
    col += vec3(1.0, 0.75, 0.45) * pow(sunDot, 42.0) * 0.95;
    col = mix(col, vec3(3.4, 2.5, 1.6), smoothstep(0.99895, 0.99955, sunDot));

    if (dir.y > 0.0) {
      vec2 uv = dir.xz / (dir.y + 0.12);
      vec2 wind = vec2(uTime * 0.006, uTime * 0.0022);

      // big cumulus
      float detail = fbm(uv * 1.9 - wind * 1.6);
      float d = fbm(uv * 0.55 + wind) * 0.72 + detail * 0.28;
      float cov = smoothstep(0.50, 0.70, d) * smoothstep(0.0, 0.10, dir.y);
      // self-shadowing: density a little towards the sun
      float dl = fbm((uv + normalize(s.xz) * 0.09) * 0.55 + wind) * 0.72 + detail * 0.28;
      float lit = clamp((d - dl) * 5.5 + 0.58, 0.0, 1.0);
      vec3 shadowCol = vec3(0.45, 0.33, 0.58);
      vec3 litCol = mix(vec3(1.0, 0.72, 0.68), vec3(1.0, 0.62, 0.36), pow(sunDot, 3.0) * 0.8 + pow(toward, 3.0) * 0.45);
      vec3 cloud = mix(shadowCol, litCol, lit);
      // silver lining on edges near the sun
      float edge = smoothstep(0.48, 0.56, d) * (1.0 - smoothstep(0.58, 0.70, d));
      cloud += vec3(1.0, 0.82, 0.56) * pow(sunDot, 10.0) * edge * 1.4;
      col = mix(col, cloud, cov * 0.93);

      // high cirrus streaks
      float ci = fbm(vec2(uv.x * 0.22, uv.y * 2.4) + wind * 0.4);
      col = mix(col, vec3(1.0, 0.80, 0.85), smoothstep(0.60, 0.86, ci) * 0.25 * smoothstep(0.08, 0.5, dir.y) * (1.0 - cov));
    } else {
      col = mix(horizon * 0.9, vec3(0.30, 0.22, 0.36), smoothstep(0.0, -0.25, dir.y));
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Colour grade applied after tone mapping (sRGB): contrast + saturation punch, teal shadows,
 * warm highlights and a soft vignette.
 */
export const GtaGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uContrast: { value: 1.12 },
    uSaturation: { value: 1.34 },
    uLift: { value: new THREE.Vector3(0.02, -0.01, 0.045) },
    uGain: { value: new THREE.Vector3(1.07, 0.98, 0.9) },
    uVignette: { value: 0.36 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform vec3 uLift;
    uniform vec3 uGain;
    uniform float uVignette;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 col = c.rgb;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);
      col = (col - 0.5) * uContrast + 0.5;
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col += uLift * (1.0 - smoothstep(0.0, 0.55, lum));
      col *= mix(vec3(1.0), uGain, smoothstep(0.35, 1.0, lum));
      vec2 d = (vUv - 0.5) * vec2(1.15, 1.0);
      col *= 1.0 - uVignette * smoothstep(0.30, 0.85, length(d) * 1.3);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
    }
  `,
};

function flareTexture(draw: (ctx: CanvasRenderingContext2D, s: number) => void, size = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Warm sun glare + hexagonal ghosts (positioned far along the sun direction each frame) */
export function createSunFlare(): Lensflare {
  const glow = flareTexture((ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,250,235,1)');
    g.addColorStop(0.12, 'rgba(255,225,170,0.85)');
    g.addColorStop(0.35, 'rgba(255,180,110,0.22)');
    g.addColorStop(1, 'rgba(255,160,90,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });
  const hex = flareTexture((ctx, s) => {
    ctx.translate(s / 2, s / 2);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      ctx.lineTo(Math.cos(a) * s * 0.45, Math.sin(a) * s * 0.45);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.45);
    g.addColorStop(0, 'rgba(255,255,255,0.10)');
    g.addColorStop(0.8, 'rgba(255,255,255,0.28)');
    g.addColorStop(1, 'rgba(255,255,255,0.05)');
    ctx.fillStyle = g;
    ctx.fill();
  }, 128);
  const ring = flareTexture((ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.32, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,230,200,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });

  const flare = new Lensflare();
  flare.addElement(new LensflareElement(glow, 620, 0, new THREE.Color(1.0, 0.92, 0.8)));
  flare.addElement(new LensflareElement(hex, 70, 0.55, new THREE.Color(1.0, 0.75, 0.45)));
  flare.addElement(new LensflareElement(hex, 110, 0.68, new THREE.Color(0.55, 0.8, 1.0)));
  flare.addElement(new LensflareElement(ring, 220, 0.85, new THREE.Color(1.0, 0.85, 0.6)));
  flare.addElement(new LensflareElement(hex, 55, 1.0, new THREE.Color(0.7, 1.0, 0.7)));
  flare.frustumCulled = false;
  return flare;
}
