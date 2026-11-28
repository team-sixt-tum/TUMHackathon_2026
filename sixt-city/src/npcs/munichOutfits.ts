import * as THREE from 'three';
import { NpcModelId } from './npcConfig';

/**
 * Munich-style wardrobe for the 4 base NPC faces (mirrors src/police/policeLivery.ts):
 * Each character face is reused with 5 distinct Munich outfits — a realistic mix of
 * Bavarian Trachten-Chic (Loden-Janker, Trachtenhemd-Karo, Dirndl-Farben, Hirschleder-Braun,
 * Haferlschuhe), Maximilianstraße / Ludwigstraße smart-casual, and Schwabing street style.
 *
 * Repainted textures are cached once per (model, outfit, material) and shared across clones.
 */

export type GarmentPattern = 'solid' | 'gingham_blue' | 'gingham_red' | 'gingham_green' | 'loden' | 'plaid_bavaria';

export interface MunichOutfit {
  id: string;
  label: string;
  /** Primary upper garment (jacket / sweater / blazer / bodice) */
  top: [number, number, number];
  topPattern?: GarmentPattern;
  /** Secondary upper garment (inner blouse / collared shirt where the model has two layers) */
  innerTop?: [number, number, number];
  innerPattern?: GarmentPattern;
  /** Bottom garment (skirt / shorts / chinos / Lederhosen-tone trousers) */
  bottom: [number, number, number];
  bottomPattern?: GarmentPattern;
  /** Footwear (Haferlschuhe / leather boots / clean sneakers) */
  shoes: [number, number, number];
}

export const MUNICH_OUTFITS: Record<NpcModelId, readonly MunichOutfit[]> = {
  girl1: [
    {
      id: 'girl1-tracht-green',
      label: 'Tannengrün & Karo',
      top: [44, 92, 66],       // Bavarian forest green Trachten cardigan
      topPattern: 'loden',
      bottom: [42, 74, 128],   // Bavarian blue-white check skirt/shorts
      bottomPattern: 'gingham_blue',
      shoes: [242, 240, 234],  // clean white sneakers
    },
    {
      id: 'girl1-maximilian-camel',
      label: 'Maximilianstraße Camel',
      top: [198, 162, 120],    // warm camel knit
      topPattern: 'loden',
      bottom: [34, 46, 72],    // classic dark navy
      shoes: [244, 242, 238],
    },
    {
      id: 'girl1-bordeaux-chic',
      label: 'Bordeaux & Creme',
      top: [132, 38, 54],      // deep wine-red Dirndl tone
      topPattern: 'solid',
      bottom: [214, 204, 186], // warm cream/sand
      shoes: [94, 58, 40],     // cognac leather
    },
    {
      id: 'girl1-schwabing-cream',
      label: 'Schwabing Creme & Denim',
      top: [236, 229, 214],    // oatmeal cream sweater
      topPattern: 'loden',
      bottom: [58, 86, 122],   // classic Munich indigo denim
      shoes: [246, 245, 242],
    },
    {
      id: 'girl1-isartor-red',
      label: 'Münchner Rot & Anthrazit',
      top: [168, 42, 46],      // rich Munich red
      bottom: [54, 58, 64],    // charcoal
      shoes: [238, 236, 230],
    },
  ],

  girl2: [
    {
      id: 'girl2-dirndl-forest',
      label: 'Dirndl-Look Tannengrün',
      top: [42, 86, 62],       // forest green Trachtenjanker
      topPattern: 'loden',
      innerTop: [246, 244, 238], // crisp white Dirndl blouse
      bottom: [48, 84, 138],   // Bavarian blue-white Karo pleated skirt
      bottomPattern: 'gingham_blue',
      shoes: [108, 66, 40],    // brown leather boots
    },
    {
      id: 'girl2-dirndl-bordeaux',
      label: 'Wiesn-Chic Bordeaux',
      top: [122, 34, 48],      // deep bordeaux jacket
      topPattern: 'loden',
      innerTop: [248, 244, 236],
      bottom: [52, 92, 68],    // forest-green Bavarian plaid skirt
      bottomPattern: 'gingham_green',
      shoes: [62, 42, 34],     // espresso boots
    },
    {
      id: 'girl2-ludwig-camel',
      label: 'Ludwigstraße Camel & Navy',
      top: [194, 158, 114],    // camel wool jacket
      topPattern: 'loden',
      innerTop: [242, 240, 235],
      bottom: [34, 48, 76],    // dark navy skirt
      bottomPattern: 'plaid_bavaria',
      shoes: [116, 72, 44],    // cognac boots
    },
    {
      id: 'girl2-altstadt-navy',
      label: 'Altstadt Navy & Rotkaro',
      top: [36, 52, 84],       // tailored navy jacket
      innerTop: [234, 238, 244],
      bottom: [148, 40, 48],   // traditional red-white check skirt
      bottomPattern: 'gingham_red',
      shoes: [42, 38, 36],     // black leather boots
    },
    {
      id: 'girl2-maxvorstadt-olive',
      label: 'Maxvorstadt Loden & Creme',
      top: [102, 110, 76],     // olive Loden jacket
      topPattern: 'loden',
      innerTop: [246, 240, 228],
      bottom: [184, 168, 144], // warm sand/taupe skirt
      shoes: [96, 62, 40],
    },
  ],

  man1: [
    {
      id: 'man1-janker-loden',
      label: 'Loden-Janker & Trachtenhemd',
      top: [66, 86, 68],       // classic Bavarian grey-green Loden Janker
      topPattern: 'loden',
      innerTop: [235, 242, 248], // blue-white Bavarian check shirt
      innerPattern: 'gingham_blue',
      bottom: [112, 78, 52],   // Hirschleder-brown trousers
      shoes: [76, 48, 32],     // brown Haferlschuhe
    },
    {
      id: 'man1-janker-anthrazit',
      label: 'Anthrazit-Janker & Rotkaro',
      top: [64, 68, 72],       // anthracite wool Janker
      topPattern: 'loden',
      innerTop: [246, 238, 238],
      innerPattern: 'gingham_red',
      bottom: [94, 68, 48],    // dark brown Trachtenhose
      shoes: [58, 40, 30],
    },
    {
      id: 'man1-bogenhausen-navy',
      label: 'Bogenhausen Navy & Beige',
      top: [34, 50, 82],       // Munich navy blazer
      topPattern: 'loden',
      innerTop: [224, 236, 248], // crisp light-blue Oxford shirt
      bottom: [194, 178, 150], // sand/beige chinos
      shoes: [118, 74, 42],    // cognac derbies
    },
    {
      id: 'man1-ludwig-camel',
      label: 'Ludwigstraße Camel & Navy',
      top: [176, 142, 102],    // camel blazer
      topPattern: 'loden',
      innerTop: [246, 246, 244], // crisp white shirt
      bottom: [38, 50, 74],    // dark navy trousers
      shoes: [92, 58, 36],
    },
    {
      id: 'man1-residenz-tweed',
      label: 'Residenz Braun-Loden',
      top: [108, 86, 68],      // warm brown tweed/Loden jacket
      topPattern: 'loden',
      innerTop: [242, 246, 240],
      innerPattern: 'gingham_green',
      bottom: [62, 66, 72],    // charcoal wool trousers
      shoes: [48, 42, 38],
    },
  ],

  man2: [
    {
      id: 'man2-trachtenhemd-blau',
      label: 'Trachtenhemd Blau-Weiß',
      top: [68, 114, 178],     // classic Bavarian blue-white check shirt
      topPattern: 'gingham_blue',
      bottom: [108, 74, 48],   // Lederhosen-brown pants
      shoes: [84, 54, 34],     // brown Haferlschuhe
    },
    {
      id: 'man2-trachtenhemd-rot',
      label: 'Trachtenhemd Rot-Weiß',
      top: [174, 52, 56],      // Bavarian red-white check shirt
      topPattern: 'gingham_red',
      bottom: [62, 66, 70],    // charcoal trousers
      shoes: [72, 48, 32],
    },
    {
      id: 'man2-loden-pullover',
      label: 'Tannengrün Strick & Chino',
      top: [48, 90, 66],       // forest green Loden pullover
      topPattern: 'loden',
      bottom: [188, 172, 142], // beige Munich chinos
      shoes: [108, 68, 40],
    },
    {
      id: 'man2-schwabing-cream',
      label: 'Schwabing Creme & Navy',
      top: [232, 224, 208],    // cream knit pullover
      topPattern: 'loden',
      bottom: [40, 56, 86],    // dark navy jeans
      shoes: [96, 64, 42],
    },
    {
      id: 'man2-maxvorstadt-bordeaux',
      label: 'Maxvorstadt Bordeaux & Olive',
      top: [128, 42, 54],      // burgundy knit
      topPattern: 'loden',
      bottom: [88, 96, 74],    // olive trousers
      shoes: [52, 42, 36],
    },
  ],
};

/* ------------------------------------------------------------------ texture repainting */

const materialCache = new Map<string, THREE.MeshStandardMaterial>();

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/** Deterministic subtle fabric pattern RGB at pixel (x, y) */
function patternColor(
  base: [number, number, number],
  pattern: GarmentPattern | undefined,
  x: number,
  y: number,
  w: number
): [number, number, number] {
  if (!pattern || pattern === 'solid') return base;
  const scale = Math.max(4, Math.round(w / 44));
  if (pattern === 'loden') {
    // Subtle Bavarian Loden wool heather weave
    const h = (((x * 374761393 + y * 668265263) ^ (x >> 1)) >>> 0) % 256;
    const grain = (h / 255 - 0.5) * 16 + (((x + y) & 1) ? 4 : -4);
    return [clamp255(base[0] + grain), clamp255(base[1] + grain), clamp255(base[2] + grain)];
  }
  if (pattern === 'gingham_blue' || pattern === 'gingham_red' || pattern === 'gingham_green') {
    const cx = Math.floor(x / scale) & 1;
    const cy = Math.floor(y / scale) & 1;
    const accent: [number, number, number] =
      pattern === 'gingham_blue'
        ? [52, 108, 178]
        : pattern === 'gingham_red'
          ? [178, 44, 52]
          : [44, 108, 68];
    if (cx === 0 && cy === 0) return [244, 243, 238]; // white square
    if (cx === 1 && cy === 1) return accent;          // saturated check intersection
    // Mid-tone stripe intersection
    return [
      Math.round((244 + accent[0]) * 0.52),
      Math.round((243 + accent[1]) * 0.52),
      Math.round((238 + accent[2]) * 0.52),
    ];
  }
  if (pattern === 'plaid_bavaria') {
    // Subtle dark Munich wool tartan/check
    const period = Math.max(12, Math.round(w / 16));
    const sx = x % period;
    const sy = y % period;
    const line = sx < 2 || sy < 2;
    const band = (sx > period * 0.42 && sx < period * 0.58) || (sy > period * 0.42 && sy < period * 0.58);
    if (line) return [clamp255(base[0] + 46), clamp255(base[1] + 44), clamp255(base[2] + 38)];
    if (band) return [clamp255(base[0] * 0.78), clamp255(base[1] * 0.78), clamp255(base[2] * 0.82)];
    return base;
  }
  return base;
}

/** Heuristic skin detector for mixed-atlas scans (NPCgirl1 safety guard) */
function isSkinPixel(r: number, g: number, b: number): boolean {
  return r > 118 && g > 65 && b > 40 && r - g > 14 && g - b > 10 && r - b > 30;
}

/**
 * Repaints a garment texture preserving original fabric shading/folds (luminance modulation).
 * `picker(u, v, r, g, b)` returns `{ color, pattern, neutralLum }` or `null` to keep the original pixel.
 */
function repaintTexture(
  source: THREE.Texture,
  picker: (
    u: number,
    v: number,
    r: number,
    g: number,
    b: number
  ) => { color: [number, number, number]; pattern?: GarmentPattern; refLum?: number } | null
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
      const pick = picker(x / w, v, r, g, b);
      if (!pick) continue;
      // Preserve fabric folds/creases by modulating target color with normalized source luminance
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const ref = pick.refLum ?? 0.52;
      const shade = Math.max(0.32, Math.min(1.38, 0.35 + 0.65 * (lum / Math.max(0.15, ref))));
      const [tr, tg, tb] = patternColor(pick.color, pick.pattern, x, y, w);
      px[i] = clamp255(Math.round(tr * shade));
      px[i + 1] = clamp255(Math.round(tg * shade));
      px[i + 2] = clamp255(Math.round(tb * shade));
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

/** Procedural Bavarian Loden / tailored blazer fabric texture for untextured jacket meshes (man1) */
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
      const [r, g, b] = patternColor(color, pattern ?? 'loden', x, y, s);
      // Subtle vertical tailoring weave
      const weave = ((x & 3) === 0 ? -4 : 0) + (((x + y) & 3) === 0 ? 3 : 0);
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
  roughness = 0.84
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
  mat.metalness = 0.02;
  mat.needsUpdate = true;
  materialCache.set(key, mat);
  return mat;
}

/**
 * Applies a Munich-style outfit to a cloned NPC root without mutating the base template
 * or touching face/skin/hair materials.
 */
export function applyMunichOutfit(root: THREE.Object3D, modelId: NpcModelId, outfit: MunichOutfit): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const nextMats = mats.map((m) => {
      if (!(m instanceof THREE.MeshStandardMaterial)) return m;
      const name = m.name;
      const cacheKey = `${modelId}|${outfit.id}|${name}`;

      if (modelId === 'girl1') {
        if (name === 'npc_girl1_top' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (_u, _v, r, g, b) =>
              isSkinPixel(r, g, b) || (r < 12 && g < 12 && b < 12)
                ? null
                : { color: outfit.top, pattern: outfit.topPattern, refLum: 0.56 }
            )
          );
        }
        if (name === 'npc_girl1_bottom' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (_u, _v, r, g, b) =>
              isSkinPixel(r, g, b) || (r < 12 && g < 12 && b < 12)
                ? null
                : { color: outfit.bottom, pattern: outfit.bottomPattern, refLum: 0.45 }
            )
          );
        }
        if (name === 'npc_girl1_shoes' && m.map) {
          return getOrBuildMaterial(
            cacheKey,
            m,
            () =>
              repaintTexture(m.map!, (_u, _v, r, g, b) =>
                isSkinPixel(r, g, b) || (r < 12 && g < 12 && b < 12)
                  ? null
                  : { color: outfit.shoes, refLum: 0.78 }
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
              // Inner blouse/top sits in the right-top UV rectangle (u: 0.57..0.84, v: 0..0.59)
              if (u >= 0.57 && u <= 0.84 && v <= 0.59) {
                return { color: outfit.innerTop ?? [245, 243, 238], pattern: outfit.innerPattern, refLum: 0.65 };
              }
              return { color: outfit.top, pattern: outfit.topPattern, refLum: 0.24 };
            })
          );
        }
        if (name === 'TraceyLegs' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (_u, v) => {
              // Skin band sits cleanly at v: 0.34..0.55 — leave skin 100% untouched!
              if (v >= 0.335 && v <= 0.555) return null;
              if (v > 0.555) {
                // Pleated skirt
                return { color: outfit.bottom, pattern: outfit.bottomPattern, refLum: 0.36 };
              }
              // Upper tights/shorts under skirt
              return { color: [42, 44, 48], refLum: 0.24 };
            })
          );
        }
        if (name === 'TraceyBoots' && m.map) {
          return getOrBuildMaterial(
            cacheKey,
            m,
            () => repaintTexture(m.map!, () => ({ color: outfit.shoes, refLum: 0.28 })),
            0.58
          );
        }
        return m;
      }

      if (modelId === 'man1') {
        // Material__74 = outer blazer / Janker (no original texture -> woven Munich Loden/blazer texture)
        if (name === 'Material__74') {
          return getOrBuildMaterial(
            cacheKey,
            m,
            () => makeWovenJacketTexture(outfit.top, outfit.topPattern),
            0.86
          );
        }
        // Material__72 = inner shirt + collar (right 22% of UV is white shirt, left is jacket lining/lapel)
        if (name === 'Material__72' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (u, v, r, g, b) => {
              const lum = (r + g + b) / 3;
              if (u >= 0.76 || (lum > 155 && v < 0.62)) {
                return { color: outfit.innerTop ?? [242, 244, 246], pattern: outfit.innerPattern, refLum: 0.72 };
              }
              // Dark lapel/lining matches outer jacket
              if (lum < 35) return null;
              return { color: outfit.top, pattern: outfit.topPattern, refLum: 0.38 };
            })
          );
        }
        // Material__73 = trousers + belt (belt sits at bottom v >= 0.925)
        if (name === 'Material__73' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (_u, v) =>
              v >= 0.92 ? null : { color: outfit.bottom, pattern: outfit.bottomPattern, refLum: 0.38 }
            )
          );
        }
        // Material__75 = shoes (Haferlschuhe / dress shoes)
        if (name === 'Material__75' && m.map) {
          return getOrBuildMaterial(
            cacheKey,
            m,
            () => repaintTexture(m.map!, () => ({ color: outfit.shoes, refLum: 0.25 })),
            0.55
          );
        }
        return m;
      }

      if (modelId === 'man2') {
        // Material__48 = full shirt/sweater
        if (name === 'Material__48' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, () => ({
              color: outfit.top,
              pattern: outfit.topPattern,
              refLum: 0.56,
            }))
          );
        }
        // Material__43 = boots (v < 0.205) + pants (v >= 0.205)
        if (name === 'Material__43' && m.map) {
          return getOrBuildMaterial(cacheKey, m, () =>
            repaintTexture(m.map!, (_u, v) =>
              v < 0.205
                ? { color: outfit.shoes, refLum: 0.26 }
                : { color: outfit.bottom, pattern: outfit.bottomPattern, refLum: 0.22 }
            )
          );
        }
        return m;
      }

      return m;
    });

    obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
  });
}
