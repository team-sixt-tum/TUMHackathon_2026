import * as THREE from 'three';
import { NpcModelId } from './npcConfig';

/**
 * Photorealistic Munich & Bavarian Tracht wardrobe matched to the 7-character reference lineup.
 * Focuses on authentic muted natural wool/suede/cotton palettes, realistic fabric shading,
 * placed (non-tiled) Lederhose embroidery, woven Dirndl brocade & painted silk apron waistband,
 * and fine Bavarian Karo weaves so Tracht looks grounded and authentic in-game.
 *
 * Repainted textures & accessory geometries are cached once and shared across all clones.
 */

export type GarmentPattern =
  | 'solid'
  | 'cable_knit'
  | 'gingham_blue'
  | 'gingham_green'
  | 'loden'
  | 'floral_dirndl'
  | 'suede_lederhose'
  | 'denim_light'
  | 'cargo_olive'
  | 'heather_grey';

export type AccessoryTag =
  | 'munich_chest_tee'
  | 'black_bumbag'
  | 'brown_crossbody'
  | 'dirndl_rose_bow'
  | 'fcb_scarf'
  | 'fcb_chest_t'
  | 'munich_cap_m'
  | 'munich_hoodie_chest'
  | 'olive_puffer_vest';

export interface MunichOutfit {
  id: string;
  label: string;
  top: [number, number, number];
  topPattern?: GarmentPattern;
  innerTop?: [number, number, number];
  innerPattern?: GarmentPattern;
  /** Dirndl bodice color (lower inner front of TraceyTorso) */
  bodiceColor?: [number, number, number];
  /** Dirndl silk apron waistband color painted organically onto skirt waist UV */
  apronSashColor?: [number, number, number];
  bottom: [number, number, number];
  bottomPattern?: GarmentPattern;
  socks?: [number, number, number];
  man1Lederhose?: boolean;
  man1FcbJersey?: boolean;
  man2HoodieVest?: boolean;
  hideGlasses?: boolean;
  shoes: [number, number, number];
  proxyHair: [number, number, number];
  proxySkin: [number, number, number];
  accessories: AccessoryTag[];
}

export const MUNICH_OUTFITS: Record<NpcModelId, readonly MunichOutfit[]> = {
  girl1: [
    {
      id: 'girl1-munich-sport',
      label: 'MÜNCHEN Crop Tee & Denim',
      top: [236, 234, 229],
      topPattern: 'solid',
      bottom: [122, 150, 184],
      bottomPattern: 'denim_light',
      shoes: [238, 236, 231],
      proxyHair: [34, 24, 18],
      proxySkin: [188, 134, 98],
      accessories: ['munich_chest_tee', 'black_bumbag'],
    },
    {
      id: 'girl1-tracht-lederhose',
      label: 'Creme-Strick & Damen-Lederhose',
      top: [212, 198, 174],      // warm natural unbleached wool cream
      topPattern: 'cable_knit',
      bottom: [76, 54, 38],      // genuine dark walnut Hirschleder suede
      bottomPattern: 'suede_lederhose',
      shoes: [238, 235, 229],
      proxyHair: [34, 24, 18],
      proxySkin: [188, 134, 98],
      accessories: ['brown_crossbody'],
    },
  ],

  girl2: [
    {
      id: 'girl2-dirndl-classic',
      label: 'Klassisches Dirndl & Trachtenjacke',
      top: [54, 76, 56],         // authentic muted Bavarian moss-forest wool cardigan
      topPattern: 'cable_knit',
      innerTop: [236, 232, 224], // warm ivory Dirndl cotton blouse
      bodiceColor: [68, 86, 112], // desaturated slate-blue linen Dirndl Mieder
      apronSashColor: [148, 92, 102], // vintage muted altrosa silk apron sash
      bottom: [72, 90, 116],     // matching slate-blue Dirndl skirt with subtle brocade
      bottomPattern: 'floral_dirndl',
      socks: [204, 196, 180],    // natural oatmeal ribbed wool Trachten socks
      shoes: [110, 74, 46],      // worn cognac suede boots
      proxyHair: [204, 174, 118],
      proxySkin: [206, 154, 122],
      accessories: ['dirndl_rose_bow'],
    },
    {
      id: 'girl2-bordeaux-karo',
      label: 'Bordeaux-Strick & Grün-Weiß Karo',
      top: [106, 36, 44],        // deep natural wine-burgundy wool knit
      topPattern: 'cable_knit',
      innerTop: [236, 233, 227],
      bottom: [48, 92, 62],      // classic muted Bavarian Tannengrün woven Karo
      bottomPattern: 'gingham_green',
      socks: [44, 45, 48],       // matte dark charcoal knit over-the-knee socks
      shoes: [62, 43, 33],       // espresso leather boots
      proxyHair: [204, 174, 118],
      proxySkin: [206, 154, 122],
      accessories: [],
    },
  ],

  man1: [
    {
      id: 'man1-tracht-lederhose',
      label: 'Loden-Janker, Trachtenhemd & Lederhose',
      top: [58, 76, 54],         // authentic desaturated Bavarian Loden moss-green wool
      topPattern: 'loden',
      innerTop: [234, 236, 238], // warm off-white & muted Bavarian blue fine Trachtenhemd check
      innerPattern: 'gingham_blue',
      bottom: [78, 56, 38],      // rich brushed dark Hirschleder suede
      bottomPattern: 'suede_lederhose',
      socks: [208, 200, 182],    // natural oatmeal wool Kniestrümpfe (not stark white!)
      man1Lederhose: true,
      shoes: [86, 56, 36],       // matte dark-brown Haferlschuhe
      proxyHair: [38, 32, 28],
      proxySkin: [206, 154, 124],
      accessories: [],
    },
    {
      id: 'man1-fcb-fan',
      label: 'Münchner Fan-Look im Sakko',
      top: [48, 48, 52],         // matte charcoal wool blazer
      topPattern: 'loden',
      innerTop: [158, 28, 38],   // authentic deep Munich crimson jersey
      man1FcbJersey: true,
      bottom: [88, 58, 40],      // warm brown wool trousers
      bottomPattern: 'loden',
      shoes: [44, 34, 28],
      proxyHair: [38, 32, 28],
      proxySkin: [206, 154, 124],
      accessories: ['fcb_scarf', 'fcb_chest_t'],
    },
  ],

  man2: [
    {
      id: 'man2-munich-hoodie',
      label: 'MÜNCHEN Hoodie, Steppweste & Cap',
      top: [190, 188, 183],
      topPattern: 'heather_grey',
      man2HoodieVest: true,
      hideGlasses: true,
      bottom: [94, 92, 68],
      bottomPattern: 'cargo_olive',
      shoes: [228, 226, 220],
      proxyHair: [46, 48, 52],
      proxySkin: [196, 146, 114],
      accessories: ['munich_cap_m', 'munich_hoodie_chest', 'olive_puffer_vest'],
    },
    {
      id: 'man2-trachtenhemd',
      label: 'Blau-Weiß Trachtenhemd & Chino',
      top: [62, 102, 154],
      topPattern: 'gingham_blue',
      bottom: [88, 66, 46],
      bottomPattern: 'loden',
      shoes: [78, 52, 34],
      proxyHair: [36, 30, 26],
      proxySkin: [196, 146, 114],
      accessories: [],
    },
  ],
};

/** Exact 7-character reference showcase order matching the reference image left-to-right */
export const REFERENCE_LINEUP: ReadonlyArray<{ modelId: NpcModelId; outfitIndex: number }> = [
  { modelId: 'girl1', outfitIndex: 0 },
  { modelId: 'girl1', outfitIndex: 1 },
  { modelId: 'girl2', outfitIndex: 0 },
  { modelId: 'girl2', outfitIndex: 1 },
  { modelId: 'man1', outfitIndex: 0 },
  { modelId: 'man1', outfitIndex: 1 },
  { modelId: 'man2', outfitIndex: 0 },
];

/** Authentic Bavarian Trachten outfits across all 4 Munich NPC models (Lederhose, Dirndl, Trachtenhemd) */
export const TRACHTEN_LINEUP: ReadonlyArray<{ modelId: NpcModelId; outfitIndex: number }> = [
  { modelId: 'man1', outfitIndex: 0 },  // Loden-Janker, Trachtenhemd & Lederhose
  { modelId: 'girl2', outfitIndex: 0 }, // Klassisches Dirndl & Trachtenjacke
  { modelId: 'girl1', outfitIndex: 1 }, // Creme-Strick & Damen-Lederhose
  { modelId: 'man2', outfitIndex: 1 },  // Blau-Weiß Trachtenhemd & Chino
  { modelId: 'girl2', outfitIndex: 1 }, // Bordeaux-Strick & Grün-Weiß Karo
];

/* ------------------------------------------------------------------ texture repainting */

const materialCache = new Map<string, THREE.MeshStandardMaterial>();
const texCache = new Map<string, THREE.CanvasTexture>();

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function hash2(x: number, y: number): number {
  const h = (((x * 374761393 + y * 668265263) ^ (x >> 1)) >>> 0) % 256;
  return h / 255;
}

/** Smooth 2D value noise for organic suede mottling, wool heather & fabric variation */
function smoothNoise(x: number, y: number, scale: number): number {
  const sx = x / scale;
  const sy = y / scale;
  const ix = Math.floor(sx), iy = Math.floor(sy);
  const fx = sx - ix, fy = sy - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

/** Realistic textile weave & pattern RGB at pixel (x, y) */
function patternColor(
  base: [number, number, number],
  pattern: GarmentPattern | undefined,
  x: number,
  y: number,
  w: number,
  h: number
): [number, number, number] {
  if (!pattern || pattern === 'solid') return base;

  if (pattern === 'loden') {
    // Authentic Bavarian felted Loden wool: subtle organic mottled heather + micro-fiber grain
    const mottle = (smoothNoise(x, y, Math.max(8, w / 28)) - 0.5) * 14;
    const fiber = (hash2(x, y) - 0.5) * 13 + (((x + y) & 1) ? 2 : -2);
    const d = mottle + fiber;
    return [clamp255(base[0] + d), clamp255(base[1] + d), clamp255(base[2] + d)];
  }

  if (pattern === 'heather_grey') {
    const mottle = (smoothNoise(x, y, 6) - 0.5) * 16;
    const grain = (hash2(x, y) - 0.5) * 20;
    const d = mottle + grain;
    return [clamp255(base[0] + d), clamp255(base[1] + d), clamp255(base[2] + d)];
  }

  if (pattern === 'cable_knit') {
    // Authentic hand-knitted Trachten cable-knit wool (soft ribs + yarn twist, no harsh stripes)
    const ribPeriod = Math.max(4, w / 58);
    const rib = Math.sin((x / ribPeriod) * Math.PI * 2);
    const twist = Math.sin((y / Math.max(3, h / 72) + Math.floor(x / ribPeriod) * 0.6) * Math.PI * 2);
    const wool = (smoothNoise(x, y, 5) - 0.5) * 10 + (hash2(x, y) - 0.5) * 8;
    const d = rib * 10 + twist * 5 + wool;
    return [clamp255(base[0] + d), clamp255(base[1] + d), clamp255(base[2] + d)];
  }

  if (pattern === 'gingham_blue' || pattern === 'gingham_green') {
    // Authentic fine woven Bavarian Karo cotton (smaller scale + visible warp/weft thread blend!)
    const cell = Math.max(4, Math.round(w / 62));
    const px = x % (cell * 2);
    const py = y % (cell * 2);
    const inX = px < cell;
    const inY = py < cell;
    const white: [number, number, number] = [234, 232, 225];
    const accent: [number, number, number] =
      pattern === 'gingham_blue' ? [56, 98, 152] : [46, 92, 62];
    const thread = ((x + y) & 1) ? 5 : -5;
    let r: number, g: number, b: number;
    if (!inX && !inY) {
      [r, g, b] = white;
    } else if (inX && inY) {
      [r, g, b] = accent;
    } else {
      // Real gingham cross-weave alternates warp & weft threads!
      const useAccent = ((x + y) & 1) === 0;
      r = useAccent ? accent[0] * 0.65 + white[0] * 0.35 : white[0] * 0.72 + accent[0] * 0.28;
      g = useAccent ? accent[1] * 0.65 + white[1] * 0.35 : white[1] * 0.72 + accent[1] * 0.28;
      b = useAccent ? accent[2] * 0.65 + white[2] * 0.35 : white[2] * 0.72 + accent[2] * 0.28;
    }
    const micro = (hash2(x, y) - 0.5) * 7 + thread * 0.5;
    return [clamp255(r + micro), clamp255(g + micro), clamp255(b + micro)];
  }

  if (pattern === 'floral_dirndl') {
    // Authentic subtle Bavarian Streublümchen cotton Dirndl print (NOT loud polka dots!)
    // Soft muted slate-blue linen weave with delicate organic micro-vine/blossom motifs
    const weave = (((x & 1) === 0 ? 3 : -3) + ((y & 1) === 0 ? 2 : -2)) + (smoothNoise(x, y, 10) - 0.5) * 12;
    const cell = Math.max(12, Math.round(w / 32));
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    const lx = (x % cell) / cell - 0.5;
    const ly = (y % cell) / cell - 0.5;
    const jitterX = (hash2(gx * 5 + 3, gy * 11) - 0.5) * 0.34;
    const jitterY = (hash2(gx * 13, gy * 7 + 5) - 0.5) * 0.34;
    const dx = lx - jitterX;
    const dy = ly - jitterY;
    const d = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    // Only ~65% of cells have a tiny organic 5-petal folk flower or muted sage leaf sprig
    const kind = hash2(gx * 17 + 1, gy * 23 + 9);
    if (kind > 0.32) {
      const petalR = 0.135 + 0.045 * Math.cos(ang * 5 + kind * 6);
      if (d < 0.045) {
        // Tiny dusty-rose / warm ochre flower center
        return [168, 134, 118];
      }
      if (d < petalR) {
        // Soft faded cream-blue petals blended naturally into the fabric (never harsh pure white!)
        const blend = 0.52 * (1 - d / petalR) + 0.25;
        return [
          clamp255(base[0] * (1 - blend) + 214 * blend),
          clamp255(base[1] * (1 - blend) + 210 * blend),
          clamp255(base[2] * (1 - blend) + 202 * blend),
        ];
      }
      // Subtle tiny sage leaf beside blossom
      const ld = Math.hypot(dx - 0.14, dy - 0.11);
      if (ld < 0.065) {
        return [clamp255(base[0] * 0.78 + 24), clamp255(base[1] * 0.85 + 26), clamp255(base[2] * 0.76 + 14)];
      }
    }
    return [clamp255(base[0] + weave), clamp255(base[1] + weave), clamp255(base[2] + weave)];
  }

  if (pattern === 'suede_lederhose') {
    // Authentic aged Bavarian Hirschleder (deerskin suede): warm patina, worn lighter highlights,
    // fine suede nap, and NO repetitive dot grid! Placed embroidery is added per-garment below.
    const patina = (smoothNoise(x, y, Math.max(18, w / 14)) - 0.5) * 28;
    const medium = (smoothNoise(x, y, Math.max(6, w / 42)) - 0.5) * 14;
    const nap = (hash2(x, y) - 0.5) * 12;
    const d = patina + medium + nap;
    // Slight warm golden-brown undertone on lighter worn suede spots
    const warm = Math.max(0, patina) * 0.35;
    return [clamp255(base[0] + d + warm), clamp255(base[1] + d * 0.85 + warm * 0.5), clamp255(base[2] + d * 0.7)];
  }

  if (pattern === 'denim_light') {
    const twill = (((x + y * 2) & 3) === 0 ? 7 : -3) + (smoothNoise(x, y, 12) - 0.5) * 14 + (hash2(x, y) - 0.5) * 10;
    return [clamp255(base[0] + twill), clamp255(base[1] + twill), clamp255(base[2] + twill)];
  }

  if (pattern === 'cargo_olive') {
    const weave = (smoothNoise(x, y, 10) - 0.5) * 12 + (hash2(x, y) - 0.5) * 10;
    const u = x / w, v = y / h;
    const pocket =
      v > 0.44 && v < 0.66 && ((u > 0.12 && u < 0.34) || (u > 0.66 && u < 0.88)) &&
      (Math.abs(v - 0.46) < 0.01 || Math.abs(v - 0.65) < 0.008 || Math.abs(u - 0.12) < 0.008 || Math.abs(u - 0.34) < 0.008 || Math.abs(u - 0.66) < 0.008 || Math.abs(u - 0.88) < 0.008);
    if (pocket) return [clamp255(base[0] - 24), clamp255(base[1] - 24), clamp255(base[2] - 20)];
    return [clamp255(base[0] + weave), clamp255(base[1] + weave), clamp255(base[2] + weave)];
  }

  return base;
}

/**
 * Evaluates authentic placed Bavarian Lederhose embroidery (Säcklerstickerei):
 * muted antique tan-gold oak-leaf & scrolling trim ONLY along the cuff borders, side seams,
 * and front Latz bib — NEVER tiled polka dots across the whole fabric!
 */
function lederhoseEmbroidery(u: number, v: number, baseRgb: [number, number, number]): [number, number, number] {
  const emb: [number, number, number] = [176, 152, 106]; // muted antique champagne-tan embroidery thread
  const darkSeam: [number, number, number] = [44, 30, 20];

  // 1. Turned-up leather cuff hem + dark seam line at bottom of shorts (v: 0.445..0.505)
  if (v >= 0.445 && v <= 0.462) return darkSeam; // shadowed cuff edge
  if (v > 0.462 && v <= 0.515) {
    // Scrollwork embroidery border right above the cuff hem
    const wave = Math.sin(u * Math.PI * 22) * 0.012;
    if (Math.abs(v - (0.488 + wave)) < 0.0045) return emb;
    if (Math.abs(v - (0.488 - wave)) < 0.0035) return emb;
  }

  // 2. Classic front Latz (flap) piping & horn buttons (upper front center u: 0.38..0.62, v: 0.72..0.88)
  if (v >= 0.70 && v <= 0.89 && u >= 0.38 && u <= 0.62) {
    const nearEdge =
      Math.abs(u - 0.395) < 0.006 ||
      Math.abs(u - 0.605) < 0.006 ||
      Math.abs(v - 0.715) < 0.006;
    if (nearEdge) return emb;
    // Two staghorn buttons at top corners of the Latz
    if (Math.hypot((u - 0.415) * 1.3, v - 0.845) < 0.016 || Math.hypot((u - 0.585) * 1.3, v - 0.845) < 0.016) {
      return [192, 178, 152];
    }
    // Delicate symmetrical oak-leaf flourish inside the Latz
    const cx = Math.abs(u - 0.50);
    const cy = v - 0.79;
    const scroll = Math.abs(cy - Math.sin(cx * 38) * 0.028);
    if (cx > 0.015 && cx < 0.085 && scroll < 0.005) return emb;
  }

  // 3. Outer thigh side-seam embroidery strip (u near 0.25 and 0.75, v: 0.50..0.76)
  for (const su of [0.24, 0.76]) {
    if (v > 0.50 && v < 0.76 && Math.abs(u - su) < 0.025) {
      const wave = Math.sin(v * Math.PI * 24) * 0.014;
      if (Math.abs(u - (su + wave)) < 0.0045) return emb;
    }
  }

  return baseRgb;
}

function isSkinPixel(r: number, g: number, b: number): boolean {
  return r > 118 && g > 65 && b > 40 && r - g > 14 && g - b > 10 && r - b > 30;
}

function repaintTexture(
  source: THREE.Texture,
  picker: (
    u: number,
    v: number,
    r: number,
    g: number,
    b: number
  ) => {
    color: [number, number, number];
    pattern?: GarmentPattern;
    refLum?: number;
    flatShade?: boolean;
    post?: (rgb: [number, number, number], u: number, v: number) => [number, number, number];
  } | null
): THREE.CanvasTexture {
  const img = source.image as CanvasImageSource & { width: number; height: number };
  const w = img.width || 512;
  const h = img.height || 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const px = imgData.data;

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = px[i], g = px[i + 1], b = px[i + 2];
      const u = x / w;
      const pick = picker(u, v, r, g, b);
      if (!pick) continue;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const ref = pick.refLum ?? 0.52;
      const shade = pick.flatShade
        ? Math.max(0.76, Math.min(1.12, 0.74 + 0.26 * (lum / Math.max(0.15, ref))))
        : Math.max(0.32, Math.min(1.36, 0.34 + 0.66 * (lum / Math.max(0.15, ref))));
      let rgb = patternColor(pick.color, pick.pattern, x, y, w, h);
      if (pick.post) rgb = pick.post(rgb, u, v);
      px[i] = clamp255(Math.round(rgb[0] * shade));
      px[i + 1] = clamp255(Math.round(rgb[1] * shade));
      px[i + 2] = clamp255(Math.round(rgb[2] * shade));
    }
  }
  ctx.putImageData(imgData, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = source.flipY;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = source.wrapS;
  tex.wrapT = source.wrapT;
  tex.anisotropy = 4;
  return tex;
}

function makeWovenJacketTexture(color: [number, number, number], pattern?: GarmentPattern): THREE.CanvasTexture {
  const s = 256;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(s, s);
  const px = img.data;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const [r, g, b] = patternColor(color, pattern ?? 'loden', x, y, s, s);
      const weave = ((x & 3) === 0 ? -3 : 0) + (((x + y) & 3) === 0 ? 2 : 0);
      const i = (y * s + x) * 4;
      px[i] = clamp255(r + weave);
      px[i + 1] = clamp255(g + weave);
      px[i + 2] = clamp255(b + weave);
      px[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function getOrBuildMaterial(
  key: string,
  base: THREE.MeshStandardMaterial,
  buildTex: () => THREE.Texture | null,
  roughness = 0.86
): THREE.MeshStandardMaterial {
  const cached = materialCache.get(key);
  if (cached) return cached;
  const mat = base.clone();
  const tex = buildTex();
  if (tex) {
    mat.map = tex;
    mat.color.setRGB(1, 1, 1);
  }
  mat.roughness = roughness;
  mat.metalness = 0.01;
  mat.needsUpdate = true;
  materialCache.set(key, mat);
  return mat;
}

/** Applies the realistic Munich & Tracht outfit textures to a cloned NPC root */
export function applyMunichOutfit(root: THREE.Object3D, modelId: NpcModelId, outfit: MunichOutfit): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const nextMats = mats.map((m) => {
      if (!(m instanceof THREE.MeshStandardMaterial)) return m;
      const name = m.name;
      const cacheKey = `v2|${modelId}|${outfit.id}|${name}`;

      if (modelId === 'girl1') {
        if (name === 'npc_girl1_top' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (_u, _v, r, g, b) =>
              isSkinPixel(r, g, b)
                ? null
                : { color: outfit.top, pattern: outfit.topPattern, refLum: 0.58, flatShade: true }
            ),
            0.90
          );
        }
        if (name === 'npc_girl1_bottom' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (_u, _v, r, g, b) =>
              isSkinPixel(r, g, b)
                ? null
                : { color: outfit.bottom, pattern: outfit.bottomPattern, refLum: 0.45 }
            ),
            outfit.bottomPattern === 'suede_lederhose' ? 0.92 : 0.84
          );
        }
        if (name === 'npc_girl1_shoes' && m.map) {
          return getOrBuildMaterial(
            cacheKey,
            m,
            () =>
              repaintTexture(m.map!, (_u, _v, r, g, b) =>
                isSkinPixel(r, g, b) ? null : { color: outfit.shoes, refLum: 0.78 }
              ),
            0.68
          );
        }
        return m;
      }

      if (modelId === 'girl2') {
        if (name === 'TraceyTorso' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (u, v) => {
              // Inner front top rectangle: u: 0.57..0.84, v: 0..0.59
              if (u >= 0.57 && u <= 0.84 && v <= 0.59) {
                if (outfit.bodiceColor) {
                  // Classic Dirndl: lower inner front = slate-blue Mieder bodice with delicate silver lacing,
                  // upper chest = warm ivory cotton Dirndl blouse with subtle lace rim!
                  if (v < 0.35) {
                    return {
                      color: outfit.bodiceColor,
                      pattern: 'floral_dirndl',
                      refLum: 0.66,
                      post: (rgb, pu, pv) => {
                        // Delicate silver-pewter Dirndl bodice lacing (Miederhaken) down the center u ≈ 0.705
                        const cx = Math.abs(pu - 0.705);
                        if (cx < 0.032) {
                          const zig = Math.abs(cx - Math.abs((((pv * 22) % 1) - 0.5) * 0.056));
                          if (zig < 0.0038) return [184, 178, 172]; // fine lacing cord
                          if (Math.abs(cx - 0.027) < 0.004 && ((Math.floor(pv * 22) & 1) === 0)) {
                            return [196, 190, 178]; // tiny silver bodice hooks
                          }
                        }
                        // Dark piping seam at neckline transition v: 0.335..0.35
                        if (pv > 0.336) return [46, 58, 76];
                        return rgb;
                      },
                    };
                  }
                  return { color: outfit.innerTop ?? [236, 232, 224], refLum: 0.68 };
                }
                return { color: outfit.innerTop ?? [236, 233, 227], pattern: outfit.innerPattern, refLum: 0.66 };
              }
              return { color: outfit.top, pattern: outfit.topPattern, refLum: 0.24 };
            }),
            0.90
          );
        }
        if (name === 'TraceyLegs' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (u, v) => {
              // Bare skin thigh band sits at v: 0.335..0.555 -> keep 100% untouched!
              if (v >= 0.335 && v <= 0.555) return null;
              if (v > 0.555) {
                // Organic painted silk Dirndl apron waistband right along top of skirt (replaces clunky 3D ring!)
                if (outfit.apronSashColor && v < 0.635) {
                  return {
                    color: outfit.apronSashColor,
                    pattern: 'solid',
                    refLum: 0.36,
                    post: (rgb, _pu, pv) => {
                      // Subtle horizontal silk fold shading + shadowed bottom sash seam
                      const fold = Math.sin(((pv - 0.555) / 0.08) * Math.PI * 3) * 14;
                      const seam = pv > 0.625 || pv < 0.563 ? -22 : 0;
                      return [
                        clamp255(rgb[0] + fold + seam),
                        clamp255(rgb[1] + fold * 0.8 + seam),
                        clamp255(rgb[2] + fold * 0.8 + seam),
                      ];
                    },
                  };
                }
                // Delicate scalloped ivory cotton lace trim along the very bottom hem of Dirndl skirt
                if (outfit.bottomPattern === 'floral_dirndl' && v > 0.935) {
                  const scallop = Math.sin(u * Math.PI * 52) * 0.012;
                  if (v > 0.952 + scallop) {
                    return { color: [228, 224, 214], pattern: 'solid', refLum: 0.38 };
                  }
                }
                return { color: outfit.bottom, pattern: outfit.bottomPattern, refLum: 0.36 };
              }
              // Over-the-knee Trachten socks (v: 0.00..0.335) with realistic knit ribbing & soft top cuff
              return {
                color: outfit.socks ?? [44, 45, 48],
                pattern: outfit.socks && outfit.socks[0] > 140 ? 'cable_knit' : 'solid',
                refLum: 0.24,
                post: (rgb, _pu, pv) => {
                  // Subtle folded ribbed cuff & slight shadow near top edge of sock
                  if (pv > 0.312) {
                    return [clamp255(rgb[0] - 18), clamp255(rgb[1] - 18), clamp255(rgb[2] - 16)];
                  }
                  return rgb;
                },
              };
            }),
            0.88
          );
        }
        if (name === 'TraceyBoots' && m.map) {
          return getOrBuildMaterial(
            cacheKey,
            m,
            () => repaintTexture(m.map!, () => ({ color: outfit.shoes, refLum: 0.28 })),
            0.66
          );
        }
        return m;
      }

      if (modelId === 'man1') {
        if (name === 'Material__74') {
          return getOrBuildMaterial(
            cacheKey,
            m,
            () => makeWovenJacketTexture(outfit.top, outfit.topPattern),
            0.90
          );
        }
        if (name === 'Material__72' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (u, v, r, g, b) => {
              const lum = (r + g + b) / 3;
              if (u >= 0.76 || (lum > 145 && v < 0.65)) {
                if (outfit.man1FcbJersey) {
                  if (v > 0.50 && u >= 0.76) return { color: [232, 232, 234], refLum: 0.72 };
                  return { color: outfit.innerTop ?? [158, 28, 38], refLum: 0.72, flatShade: true };
                }
                return { color: outfit.innerTop ?? [234, 236, 238], pattern: outfit.innerPattern, refLum: 0.72 };
              }
              if (lum < 32) return null;
              // Classic dark-green Loden trim along the Janker lapel/collar edge
              const trimColor: [number, number, number] = outfit.man1Lederhose
                ? [38, 56, 38]
                : outfit.top;
              return { color: trimColor, pattern: outfit.topPattern, refLum: 0.38 };
            }),
            0.88
          );
        }
        if (name === 'Material__73' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (_u, v) => {
              if (v >= 0.92) return null; // keep dark leather belt & metal buckle
              if (outfit.man1Lederhose) {
                // Lower calf (v < 0.285): natural oatmeal wool Trachten-Kniestrümpfe + muted forest-green bands
                if (v < 0.285) {
                  const greenBand = (v > 0.256 && v < 0.273) || (v > 0.228 && v < 0.242);
                  return {
                    color: greenBand ? [42, 66, 44] : outfit.socks ?? [208, 200, 182],
                    pattern: 'cable_knit',
                    refLum: 0.38,
                    flatShade: true,
                    post: (rgb, _pu, pv) => {
                      // Soft cuff shadow right at top rim of sock
                      if (pv > 0.276) return [clamp255(rgb[0] - 24), clamp255(rgb[1] - 24), clamp255(rgb[2] - 22)];
                      return rgb;
                    },
                  };
                }
                // Exposed knees (v: 0.285..0.445): realistic warm skin with soft shadow under Lederhose hem
                if (v < 0.445) {
                  return {
                    color: [198, 148, 118],
                    refLum: 0.38,
                    flatShade: true,
                    post: (rgb, _pu, pv) => {
                      // Natural occlusion shadow directly beneath the Lederhose hem & above sock rim
                      const hemAO = pv > 0.415 ? 1 - ((pv - 0.415) / 0.03) * 0.28 : 1;
                      const sockAO = pv < 0.305 ? 0.86 + ((pv - 0.285) / 0.02) * 0.14 : 1;
                      const k = hemAO * sockAO;
                      return [clamp255(rgb[0] * k), clamp255(rgb[1] * k), clamp255(rgb[2] * k)];
                    },
                  };
                }
                // Authentic brushed Hirschleder suede Lederhose with placed Bavarian embroidery!
                return {
                  color: outfit.bottom,
                  pattern: 'suede_lederhose',
                  refLum: 0.38,
                  post: (rgb, pu, pv) => lederhoseEmbroidery(pu, pv, rgb),
                };
              }
              return { color: outfit.bottom, pattern: outfit.bottomPattern, refLum: 0.38 };
            }),
            outfit.man1Lederhose ? 0.92 : 0.86
          );
        }
        if (name === 'Material__75' && m.map) {
          return getOrBuildMaterial(
            cacheKey,
            m,
            () => repaintTexture(m.map!, () => ({ color: outfit.shoes, refLum: 0.25 })),
            0.64
          );
        }
        return m;
      }

      if (modelId === 'man2') {
        if (name === 'Material__65' && outfit.hideGlasses) {
          obj.visible = false;
          return m;
        }
        if (name === 'Material__48' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (u, v) => {
              if (outfit.man2HoodieVest) {
                if (v >= 0.70) {
                  return { color: outfit.top, pattern: 'heather_grey', refLum: 0.58 };
                }
                const isCenterOpening = u > 0.36 && u < 0.64 && v < 0.62;
                if (isCenterOpening) {
                  return { color: outfit.top, pattern: 'heather_grey', refLum: 0.58 };
                }
                const baffle = Math.abs(((v * 12) % 1) - 0.5) > 0.44;
                return {
                  color: baffle ? [46, 50, 34] : [70, 76, 50],
                  pattern: 'loden',
                  refLum: 0.56,
                };
              }
              return { color: outfit.top, pattern: outfit.topPattern, refLum: 0.56 };
            }),
            0.88
          );
        }
        if (name === 'Material__43' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (_u, v) =>
              v < 0.205
                ? { color: outfit.shoes, refLum: 0.26, flatShade: true }
                : { color: outfit.bottom, pattern: outfit.bottomPattern, refLum: 0.22 }
            ),
            0.88
          );
        }
        return m;
      }

      return m;
    });

    obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
  });
}

/* ------------------------------------------------------------------ lightweight 3D Munich accessories (LOD 0 only!) */

function munichSkylineTexture(bgTransparent: boolean, textColor = '#1c1e22'): THREE.CanvasTexture {
  const key = `skyline|${bgTransparent}|${textColor}`;
  const cached = texCache.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);
  if (!bgTransparent) {
    ctx.fillStyle = '#eceae5';
    ctx.fillRect(0, 0, 512, 256);
  }
  ctx.fillStyle = textColor;
  ctx.font = '900 84px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('MÜNCHEN', 256, 78);

  ctx.beginPath();
  ctx.moveTo(76, 220);
  ctx.lineTo(135, 220);
  ctx.lineTo(135, 192);
  ctx.lineTo(176, 192);
  ctx.lineTo(176, 178);
  ctx.lineTo(205, 178);
  ctx.lineTo(205, 134);
  ctx.quadraticCurveTo(219, 108, 233, 134);
  ctx.lineTo(233, 168);
  ctx.lineTo(252, 168);
  ctx.lineTo(252, 134);
  ctx.quadraticCurveTo(266, 108, 280, 134);
  ctx.lineTo(280, 184);
  ctx.lineTo(318, 184);
  ctx.lineTo(324, 146);
  ctx.lineTo(330, 184);
  ctx.lineTo(380, 184);
  ctx.lineTo(380, 205);
  ctx.lineTo(436, 205);
  ctx.lineTo(436, 220);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, tex);
  return tex;
}

function fcbChestTexture(): THREE.CanvasTexture {
  const key = 'fcb_chest';
  const cached = texCache.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  ctx.fillStyle = '#efefef';
  ctx.beginPath();
  ctx.arc(178, 72, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#b41b2a';
  ctx.beginPath();
  ctx.arc(178, 72, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2468b4';
  ctx.beginPath();
  ctx.arc(178, 72, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2f2f0';
  ctx.fillRect(173, 66, 5, 5);
  ctx.fillRect(179, 72, 5, 5);

  ctx.fillStyle = '#f2f2f0';
  ctx.font = '900 108px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('T', 128, 166);
  for (const dx of [-52, 52]) ctx.fillRect(128 + dx - 6, 162, 12, 12);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, tex);
  return tex;
}

function fcbScarfTexture(): THREE.CanvasTexture {
  const key = 'fcb_scarf_v2';
  const cached = texCache.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  for (let y = 0; y < 512; y += 38) {
    ctx.fillStyle = (Math.floor(y / 38) & 1) === 0 ? '#9e1d28' : '#e4e0d8';
    ctx.fillRect(0, y, 128, 38);
  }
  // Subtle woven knit shading along scarf edges
  const grad = ctx.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.22)');
  grad.addColorStop(0.2, 'rgba(0,0,0,0)');
  grad.addColorStop(0.8, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, tex);
  return tex;
}

function capMTexture(): THREE.CanvasTexture {
  const key = 'cap_m';
  const cached = texCache.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  ctx.fillStyle = '#ecece6';
  ctx.font = '900 88px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('M', 64, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, tex);
  return tex;
}

const accGeo = {
  chestPatch: new THREE.PlaneGeometry(0.24, 0.12),
  hoodieFrontPanel: new THREE.PlaneGeometry(0.23, 0.34),
  fcbPatch: new THREE.PlaneGeometry(0.18, 0.18),
  bumbagBody: new THREE.CapsuleGeometry(0.036, 0.095, 4, 8),
  strap: new THREE.BoxGeometry(0.026, 0.30, 0.014),
  shoulderBag: new THREE.BoxGeometry(0.075, 0.15, 0.14),
  // Delicate silk Dirndl bow knot + soft satin tails (waistband itself is painted onto the skirt UV!)
  bowKnot: new THREE.SphereGeometry(0.022, 8, 6),
  bowLoop: new THREE.CapsuleGeometry(0.018, 0.032, 4, 8),
  bowTail: new THREE.PlaneGeometry(0.032, 0.21),
  scarfStrip: new THREE.BoxGeometry(0.056, 0.42, 0.018),
  scarfCollar: new THREE.TorusGeometry(0.092, 0.028, 6, 16),
  capCrown: new THREE.SphereGeometry(0.112, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56),
  capBrim: new THREE.CylinderGeometry(0.105, 0.112, 0.014, 12, 1, false, -Math.PI * 0.42, Math.PI * 0.84),
  capBadge: new THREE.PlaneGeometry(0.065, 0.065),
  vestCollar: new THREE.TorusGeometry(0.108, 0.032, 6, 16),
  packStrap: new THREE.BoxGeometry(0.034, 0.25, 0.020),
};

const accMat = {
  blackNylon: new THREE.MeshStandardMaterial({ color: '#1b1d20', roughness: 0.65 }),
  brownLeather: new THREE.MeshStandardMaterial({ color: '#6b472d', roughness: 0.75 }),
  // Muted vintage altrosa satin for delicate Dirndl bow knot & tails
  altrosaSilk: new THREE.MeshStandardMaterial({ color: '#8f5864', roughness: 0.56, side: THREE.DoubleSide }),
  charcoalCap: new THREE.MeshStandardMaterial({ color: '#383b40', roughness: 0.85, side: THREE.DoubleSide }),
  oliveVest: new THREE.MeshStandardMaterial({ color: '#464d32', roughness: 0.84 }),
};

function addToBone(
  bone: THREE.Bone,
  obj: THREE.Object3D,
  worldPos: THREE.Vector3,
  worldRotEuler: THREE.Euler,
  outHandles: THREE.Object3D[]
): void {
  const wq = bone.getWorldQuaternion(new THREE.Quaternion());
  const ws = bone.getWorldScale(new THREE.Vector3());
  const localPos = bone.worldToLocal(worldPos.clone());
  const targetQ = new THREE.Quaternion().setFromEuler(worldRotEuler);
  obj.position.copy(localPos);
  obj.quaternion.copy(wq.clone().invert().multiply(targetQ));
  obj.scale.set(1 / Math.max(0.01, ws.x), 1 / Math.max(0.01, ws.y), 1 / Math.max(0.01, ws.z));
  bone.add(obj);
  outHandles.push(obj);
}

/**
 * Attaches lightweight 3D Munich accessories directly to the character's Mixamo bones.
 * Returned handles are toggled cleanly by LOD 0 (< 28 m) so distant NPCs pay zero cost.
 */
export function attachMunichAccessories(
  root: THREE.Object3D,
  outfit: MunichOutfit,
  bones: Map<string, THREE.Bone>
): THREE.Object3D[] {
  const handles: THREE.Object3D[] = [];
  if (outfit.accessories.length === 0) return handles;

  root.updateMatrixWorld(true);
  const spine2 = bones.get('Spine2');
  const spine = bones.get('Spine') ?? bones.get('Hips');
  const head = bones.get('Head');

  for (const tag of outfit.accessories) {
    if (tag === 'munich_chest_tee' && spine2) {
      const mat = new THREE.MeshStandardMaterial({
        map: munichSkylineTexture(true, '#1a1c20'),
        transparent: true,
        depthWrite: false,
        roughness: 0.88,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      });
      const m = new THREE.Mesh(accGeo.chestPatch, mat);
      m.scale.set(0.88, 0.88, 1);
      addToBone(spine2, m, new THREE.Vector3(0, 1.255, 0.148), new THREE.Euler(-0.08, 0, 0), handles);
    }

    if (tag === 'black_bumbag' && spine2) {
      const g = new THREE.Group();
      const bag = new THREE.Mesh(accGeo.bumbagBody, accMat.blackNylon);
      bag.rotation.z = Math.PI * 0.36;
      g.add(bag);
      const strap = new THREE.Mesh(accGeo.strap, accMat.blackNylon);
      strap.position.set(-0.04, 0.09, -0.018);
      strap.rotation.z = -0.66;
      g.add(strap);
      addToBone(spine2, g, new THREE.Vector3(-0.02, 1.15, 0.136), new THREE.Euler(0, 0, 0), handles);
    }

    if (tag === 'brown_crossbody' && spine) {
      const bag = new THREE.Mesh(accGeo.shoulderBag, accMat.brownLeather);
      addToBone(spine, bag, new THREE.Vector3(0.185, 0.90, 0.01), new THREE.Euler(0, 0.15, 0.08), handles);
      if (spine2) {
        const strap = new THREE.Mesh(accGeo.strap, accMat.brownLeather);
        addToBone(spine2, strap, new THREE.Vector3(0.11, 1.24, 0.115), new THREE.Euler(0, 0, -0.32), handles);
      }
    }

    if (tag === 'dirndl_rose_bow' && spine) {
      // Delicate tucked silk bow knot + soft curved tails at front-left hip (NO chunky 3D ring!)
      const g = new THREE.Group();
      const knot = new THREE.Mesh(accGeo.bowKnot, accMat.altrosaSilk);
      const b1 = new THREE.Mesh(accGeo.bowLoop, accMat.altrosaSilk);
      b1.rotation.z = Math.PI / 2 + 0.25;
      b1.position.set(0.032, 0.008, -0.004);
      const b2 = new THREE.Mesh(accGeo.bowLoop, accMat.altrosaSilk);
      b2.rotation.z = Math.PI / 2 - 0.25;
      b2.position.set(-0.032, 0.008, -0.004);
      const t1 = new THREE.Mesh(accGeo.bowTail, accMat.altrosaSilk);
      t1.position.set(0.018, -0.105, 0.004);
      t1.rotation.z = 0.14;
      const t2 = new THREE.Mesh(accGeo.bowTail, accMat.altrosaSilk);
      t2.position.set(-0.018, -0.11, 0.002);
      t2.rotation.z = -0.11;
      g.add(knot, b1, b2, t1, t2);
      addToBone(spine, g, new THREE.Vector3(-0.075, 0.975, 0.158), new THREE.Euler(-0.06, -0.38, 0), handles);
    }

    if (tag === 'fcb_scarf' && spine2) {
      const scarfMat = new THREE.MeshStandardMaterial({ map: fcbScarfTexture(), roughness: 0.92 });
      const g = new THREE.Group();
      const collar = new THREE.Mesh(accGeo.scarfCollar, scarfMat);
      collar.rotation.x = Math.PI / 2 + 0.18;
      collar.position.set(0, 0.155, -0.015);
      const leftStrip = new THREE.Mesh(accGeo.scarfStrip, scarfMat);
      leftStrip.position.set(0.084, -0.055, 0.124);
      leftStrip.rotation.z = 0.05;
      const rightStrip = new THREE.Mesh(accGeo.scarfStrip, scarfMat);
      rightStrip.position.set(-0.084, -0.055, 0.124);
      rightStrip.rotation.z = -0.05;
      g.add(collar, leftStrip, rightStrip);
      addToBone(spine2, g, new THREE.Vector3(0, 1.35, -0.01), new THREE.Euler(0, 0, 0), handles);
    }

    if (tag === 'fcb_chest_t' && spine2) {
      const mat = new THREE.MeshStandardMaterial({
        map: fcbChestTexture(),
        transparent: true,
        depthWrite: false,
        roughness: 0.80,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      });
      const m = new THREE.Mesh(accGeo.fcbPatch, mat);
      addToBone(spine2, m, new THREE.Vector3(0, 1.32, 0.132), new THREE.Euler(0, 0, 0), handles);
    }

    if (tag === 'munich_cap_m' && head) {
      const g = new THREE.Group();
      const crown = new THREE.Mesh(accGeo.capCrown, accMat.charcoalCap);
      crown.scale.set(1.02, 0.96, 1.12);
      const brim = new THREE.Mesh(accGeo.capBrim, accMat.charcoalCap);
      brim.position.set(0, 0.008, 0.075);
      brim.rotation.x = 0.14;
      const badgeMat = new THREE.MeshStandardMaterial({
        map: capMTexture(),
        transparent: true,
        depthWrite: false,
        roughness: 0.72,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      });
      const badge = new THREE.Mesh(accGeo.capBadge, badgeMat);
      badge.position.set(0, 0.052, 0.122);
      badge.rotation.x = -0.22;
      g.add(crown, brim, badge);
      addToBone(head, g, new THREE.Vector3(0, 1.71, -0.005), new THREE.Euler(-0.06, 0, 0), handles);
    }

    if (tag === 'munich_hoodie_chest' && spine2) {
      const panelTex = (() => {
        const key = 'hoodie_front_panel_v2';
        const c0 = texCache.get(key);
        if (c0) return c0;
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 384;
        const ctx = c.getContext('2d')!;
        ctx.clearRect(0, 0, 256, 384);
        const grad = ctx.createLinearGradient(0, 0, 256, 0);
        grad.addColorStop(0.0, 'rgba(192,190,185,0)');
        grad.addColorStop(0.14, 'rgba(192,190,185,0.96)');
        grad.addColorStop(0.86, 'rgba(192,190,185,0.96)');
        grad.addColorStop(1.0, 'rgba(192,190,185,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 20, 256, 344);
        ctx.strokeStyle = 'rgba(140,138,133,0.85)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(108, 22); ctx.lineTo(104, 84); ctx.moveTo(148, 22); ctx.lineTo(152, 84); ctx.stroke();
        ctx.drawImage(munichSkylineTexture(true, '#1e2024').image as CanvasImageSource, 16, 94, 224, 112);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        texCache.set(key, tex);
        return tex;
      })();
      const mat = new THREE.MeshStandardMaterial({
        map: panelTex,
        transparent: true,
        depthWrite: false,
        roughness: 0.9,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      });
      const m = new THREE.Mesh(accGeo.hoodieFrontPanel, mat);
      m.scale.set(0.92, 0.92, 1);
      addToBone(spine2, m, new THREE.Vector3(0, 1.24, 0.160), new THREE.Euler(0, 0, 0), handles);
    }

    if (tag === 'olive_puffer_vest' && spine2) {
      const g = new THREE.Group();
      const collar = new THREE.Mesh(accGeo.vestCollar, accMat.oliveVest);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(0, 0.11, -0.015);
      const ls = new THREE.Mesh(accGeo.packStrap, accMat.blackNylon);
      ls.position.set(0.14, -0.055, 0.115);
      ls.rotation.z = -0.10;
      const rs = new THREE.Mesh(accGeo.packStrap, accMat.blackNylon);
      rs.position.set(-0.14, -0.055, 0.115);
      rs.rotation.z = 0.10;
      g.add(collar, ls, rs);
      addToBone(spine2, g, new THREE.Vector3(0, 1.33, -0.01), new THREE.Euler(0, 0, 0), handles);
    }
  }

  return handles;
}
