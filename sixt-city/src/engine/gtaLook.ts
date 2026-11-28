import * as THREE from 'three';
import { Lensflare, LensflareElement } from 'three/examples/jsm/objects/Lensflare.js';

/**
 * "GTA Vice City / GTA VI sunset" look for the open-world atmosphere:
 * deep twilight violet zenith melting into electric orchid purple, flamingo pink,
 * and glowing sunset coral-gold on the horizon, backlit neon clouds, twilight stars,
 * a blazing low sun disc that blooms, lens flare, and a cinematic Vice City colour grade.
 */

/** Low golden-hour sun from the west-south-west, ~11.5 degrees high (north = -z, east = +x) */
export const GTA_SUN_DIRECTION = (() => {
  const el = THREE.MathUtils.degToRad(11.5);
  const az = THREE.MathUtils.degToRad(248);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
})();

/** Warm golden-hour sunset lighting on the city (no purple film), paired with the dramatic pink-purple sky dome */
export const GTA_LIGHTING = {
  exposure: 1.07,
  sunColor: '#ffae63',
  sunIntensity: 3.75,
  hemiSky: '#ffd6ad',
  hemiGround: '#524b4a',
  hemiIntensity: 1.02,
  fog: '#e8b38e',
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
    // Clamp pow() bases strictly > 0 so Metal/WebGL half-float targets never produce NaN in bloom/PMREM
    float sunDot = clamp(dot(dir, s), 0.0001, 1.0);
    vec2 dirXZ = length(dir.xz) > 1e-4 ? normalize(dir.xz) : vec2(1.0, 0.0);
    vec2 sunXZ = normalize(s.xz);
    float toward = clamp(dot(dirXZ, sunXZ) * 0.5 + 0.5, 0.0001, 1.0);

    // Ultra-cinematic GTA VI sunset gradient:
    // Deep cosmic violet zenith -> electric royal purple -> hot flamingo magenta -> molten sunset orange-gold
    vec3 zenith      = vec3(0.07, 0.03, 0.24);
    vec3 deepPurple  = vec3(0.36, 0.08, 0.62);
    vec3 neonOrchid  = vec3(0.86, 0.18, 0.64);
    vec3 horizonCool = vec3(1.00, 0.34, 0.68);
    vec3 horizonWarm = vec3(1.18, 0.44, 0.18);
    vec3 horizon = mix(horizonCool, horizonWarm, pow(toward, 2.0));

    vec3 col = mix(horizon, neonOrchid, smoothstep(0.0, 0.18, h));
    col = mix(col, deepPurple, smoothstep(0.14, 0.44, h));
    col = mix(col, zenith, smoothstep(0.40, 0.88, h));

    // Intense glowing pink-orange atmospheric horizon belt (Belt of Venus + solar afterglow)
    float horizonGlow = exp(-h * 9.5);
    col += mix(vec3(0.42, 0.08, 0.36), vec3(0.75, 0.24, 0.06), pow(toward, 2.0)) * horizonGlow * 0.72;

    // Crepuscular sunset sunbeams fanning out across the pink-purple sky from the sun!
    vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), s));
    vec3 sunUp = cross(s, sunRight);
    vec3 rel = dir - s * dot(dir, s);
    float rx = dot(rel, sunRight);
    float ry = dot(rel, sunUp);
    float rayAng = (rx * rx + ry * ry > 1e-6) ? atan(ry, rx) : 0.0;
    float rayPattern = 0.5 + 0.5 * sin(rayAng * 10.0 + uTime * 0.08) * cos(rayAng * 6.0 - 0.8);
    float rayMask = pow(sunDot, 2.0) * smoothstep(0.0, 0.06, h) * (1.0 - smoothstep(0.28, 0.68, h));
    col += vec3(1.15, 0.48, 0.62) * rayPattern * rayMask * 0.36;

    // Dramatic multi-ring solar Mie corona + large blazing GTA sunset sun disc
    col += vec3(1.05, 0.26, 0.58) * pow(sunDot, 3.0) * 0.58;
    col += vec3(1.15, 0.56, 0.24) * pow(sunDot, 14.0) * 0.88;
    col += vec3(1.45, 0.84, 0.44) * pow(sunDot, 64.0) * 1.15;
    float sunDisc = smoothstep(0.9966, 0.9984, sunDot);
    vec3 sunCore = mix(vec3(2.8, 1.25, 0.85), vec3(3.6, 2.55, 1.75), smoothstep(0.9978, 0.9993, sunDot));
    col = mix(col, sunCore, sunDisc);

    if (dir.y > 0.0) {
      vec2 uv = dir.xz / (dir.y + 0.13);
      vec2 wind = vec2(uTime * 0.006, uTime * 0.0022);

      // High sweeping magenta & peach sunset cirrus ribbons stretching across the purple dome
      float ci1 = fbm(vec2(uv.x * 0.22, uv.y * 2.1) + wind * 0.35);
      float ci2 = fbm(vec2(uv.x * 0.55 - uv.y * 0.35, uv.y * 1.4) - wind * 0.25);
      float ciMask = smoothstep(0.52, 0.82, ci1 * 0.65 + ci2 * 0.35) * smoothstep(0.05, 0.45, dir.y);
      vec3 ciCol = mix(vec3(1.05, 0.46, 0.86), vec3(1.25, 0.72, 0.52), pow(toward, 2.0));
      col = mix(col, ciCol, ciMask * 0.42);

      // Sculpted Vice City cumulus banks with deep plum undersides & blazing gold-pink rims
      float detail = fbm(uv * 2.1 - wind * 1.7);
      float d = fbm(uv * 0.52 + wind) * 0.70 + detail * 0.30;
      float cov = smoothstep(0.47, 0.70, d) * smoothstep(0.0, 0.10, dir.y) * (1.0 - smoothstep(0.24, 0.86, dir.y));
      float dl = fbm((uv + sunXZ * 0.10) * 0.52 + wind) * 0.70 + detail * 0.30;
      float lit = clamp((d - dl) * 5.8 + 0.52, 0.0, 1.0);
      vec3 shadowCol = vec3(0.26, 0.08, 0.44);
      vec3 litPink = vec3(1.08, 0.38, 0.74);
      vec3 litGold = vec3(1.38, 0.66, 0.32);
      vec3 litCol = mix(litPink, litGold, clamp(pow(sunDot, 2.0) * 0.9 + pow(toward, 2.4) * 0.45, 0.0, 1.0));
      vec3 cloud = mix(shadowCol, litCol, lit);

      // Fiery backlit silver-gold lining on cloud edges facing the sun
      float edge = smoothstep(0.45, 0.56, d) * (1.0 - smoothstep(0.58, 0.70, d));
      cloud += vec3(1.45, 0.78, 0.56) * pow(sunDot, 5.0) * edge * 1.85;
      col = mix(col, cloud, cov * 0.92);

      // Crisp twinkling twilight stars & faint cosmic shimmer high in the deep purple zenith
      if (dir.y > 0.30) {
        vec2 starGrid = floor(dir.xz / (dir.y + 0.02) * 155.0);
        float sv = hash(starGrid);
        if (sv > 0.9942) {
          float twinkle = 0.55 + 0.45 * sin(uTime * 3.0 + sv * 140.0);
          vec3 starCol = mix(vec3(1.1, 0.82, 1.05), vec3(0.75, 0.98, 1.2), fract(sv * 73.1));
          col += starCol * smoothstep(0.30, 0.72, dir.y) * twinkle * 1.05 * (1.0 - cov);
        }
      }
    } else {
      col = mix(horizon * 0.88, vec3(0.20, 0.08, 0.32), smoothstep(0.0, 0.25, -dir.y));
    }

    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(4.2)), 1.0);
  }
`;

/**
 * Colour grade applied after tone mapping (sRGB): crisp GTA contrast + warm golden sunset highlights,
 * clean neutral shadows (no purple cast/film), and a soft cinematic vignette.
 */
export const GtaGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uContrast: { value: 1.11 },
    uSaturation: { value: 1.24 },
    uLift: { value: new THREE.Vector3(0.004, 0.002, 0.006) },
    uGain: { value: new THREE.Vector3(1.06, 1.0, 0.92) },
    uVignette: { value: 0.28 },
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
  flare.addElement(new LensflareElement(glow, 660, 0, new THREE.Color(1.0, 0.78, 0.82)));
  flare.addElement(new LensflareElement(hex, 78, 0.52, new THREE.Color(1.0, 0.48, 0.76)));
  flare.addElement(new LensflareElement(hex, 118, 0.68, new THREE.Color(0.38, 0.88, 1.0)));
  flare.addElement(new LensflareElement(ring, 240, 0.85, new THREE.Color(1.0, 0.68, 0.78)));
  flare.addElement(new LensflareElement(hex, 60, 1.0, new THREE.Color(0.78, 0.52, 1.0)));
  flare.frustumCulled = false;
  return flare;
}
