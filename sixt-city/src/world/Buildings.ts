import * as THREE from 'three';
import { SIDEWALK_HEIGHT } from '../config/worldLayout';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { ProceduralTextures } from '../engine/ProceduralTextures';

type BuildingArchetype = 'streamlineDeco' | 'terracedResort' | 'mediterraneanVilla' | 'glassModern';

interface BuildingSpec {
  name?: string;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  stuccoColor: string;
  trimColor: string;
  neonColor: string;
  awningColor?: string;
  archetype: BuildingArchetype;
  signFace?: 'east' | 'west' | 'north' | 'south';
  cafeSide?: 'east' | 'west';
  hasCollider?: boolean;
}

const MIAMI_BUILDINGS: BuildingSpec[] = [
  // === BLOCK D (Southeast — Iconic Ocean Drive Art Deco Strip: X -9..29, Z 11..69) ===
  {
    name: 'THE COLONY',
    x: 18,
    z: 24,
    w: 16,
    d: 20,
    h: 17,
    stuccoColor: '#f8d8c8', // Warm Miami pastel peach
    trimColor: '#fffaf4',
    neonColor: '#2de2e6', // Classic Ocean Drive Art Deco aqua neon
    awningColor: '#ff5f00',
    archetype: 'streamlineDeco',
    signFace: 'east',
    cafeSide: 'east',
  },
  {
    name: 'PALOMA BEACH',
    x: 18,
    z: 50,
    w: 16,
    d: 24,
    h: 22,
    stuccoColor: '#d5f0e8', // Seafoam mint stucco
    trimColor: '#ffffff',
    neonColor: '#ff5ea8', // Iconic Vice City flamingo-pink Art Deco trim
    awningColor: '#22b8cf',
    archetype: 'streamlineDeco',
    signFace: 'east',
    cafeSide: 'east',
  },
  {
    name: 'CASA CORAL',
    x: -1,
    z: 25,
    w: 14,
    d: 21,
    h: 13.5,
    stuccoColor: '#f7e4c6', // Sunlit Spanish Mediterranean cream
    trimColor: '#e2c5a0',
    neonColor: '#ff9233',
    awningColor: '#d9480f',
    archetype: 'mediterraneanVilla',
    signFace: 'west',
  },
  {
    name: 'VERSAILLES',
    x: -1,
    z: 51,
    w: 14,
    d: 22,
    h: 20,
    stuccoColor: '#f7ccd8', // Sunset blush rose
    trimColor: '#fff6f5',
    neonColor: '#ff70a6',
    awningColor: '#1c7ed6',
    archetype: 'terracedResort',
    signFace: 'west',
  },

  // === BLOCK A (Northwest — Flamingo Art Quarter: X -69..-31, Z -69..-11) ===
  {
    name: 'DELANO BAY',
    x: -41,
    z: -26,
    w: 16,
    d: 24,
    h: 26,
    stuccoColor: '#f6f3ee', // Crisp iconic South Beach white
    trimColor: '#e0ecf4',
    neonColor: '#38e8ff',
    awningColor: '#ff5f00',
    archetype: 'terracedResort',
    signFace: 'east',
  },
  {
    name: 'SUNSET CLUB',
    x: -41,
    z: -53,
    w: 16,
    d: 22,
    h: 16,
    stuccoColor: '#fae0c4', // Apricot Art Deco
    trimColor: '#ffffff',
    neonColor: '#ff6b35',
    awningColor: '#20c997',
    archetype: 'streamlineDeco',
    signFace: 'east',
  },
  {
    x: -60,
    z: -27,
    w: 14,
    d: 24,
    h: 21,
    stuccoColor: '#e4edf5',
    trimColor: '#ffffff',
    neonColor: '#4dabf7',
    archetype: 'glassModern',
  },
  {
    x: -60,
    z: -54,
    w: 14,
    d: 20,
    h: 13,
    stuccoColor: '#f5d6c6',
    trimColor: '#fff5ec',
    neonColor: '#ff875c',
    awningColor: '#15aabf',
    archetype: 'mediterraneanVilla',
  },

  // === BLOCK C (Southwest — Midtown Resorts: X -69..-31, Z 11..69) ===
  {
    name: 'OCEAN BREEZE',
    x: -41,
    z: 26,
    w: 16,
    d: 24,
    h: 27,
    stuccoColor: '#dff2ec',
    trimColor: '#ffffff',
    neonColor: '#20e3b2',
    awningColor: '#ff5f00',
    archetype: 'glassModern',
    signFace: 'east',
  },
  {
    x: -41,
    z: 53,
    w: 16,
    d: 22,
    h: 16.5,
    stuccoColor: '#fbe4c8',
    trimColor: '#ffffff',
    neonColor: '#ff5ea8',
    awningColor: '#3b5bdb',
    archetype: 'streamlineDeco',
  },
  {
    name: 'BISCAYNE GRAND',
    x: -60,
    z: 26,
    w: 14,
    d: 24,
    h: 31,
    stuccoColor: '#f4eee8',
    trimColor: '#e2d8cc',
    neonColor: '#ff7b00',
    archetype: 'terracedResort',
    signFace: 'north',
  },
  {
    x: -60,
    z: 54,
    w: 14,
    d: 20,
    h: 14,
    stuccoColor: '#f5d4dc',
    trimColor: '#fff8f5',
    neonColor: '#ff66a3',
    awningColor: '#f59f00',
    archetype: 'mediterraneanVilla',
  },

  // === OUTER PERIMETER FRAMING RESORTS (West, North, South) ===
  { x: -102, z: -64, w: 16, d: 28, h: 28, stuccoColor: '#f2e8dc', trimColor: '#ffffff', neonColor: '#2de2e6', archetype: 'terracedResort' },
  { x: -102, z: -26, w: 16, d: 28, h: 35, stuccoColor: '#e6eff7', trimColor: '#ffffff', neonColor: '#ff5f00', archetype: 'glassModern' },
  { x: -102, z: 16, w: 16, d: 28, h: 22, stuccoColor: '#f8d9c8', trimColor: '#ffffff', neonColor: '#ff5ea8', archetype: 'streamlineDeco' },
  { x: -102, z: 58, w: 16, d: 30, h: 32, stuccoColor: '#ddf1ea', trimColor: '#ffffff', neonColor: '#38e8ff', archetype: 'terracedResort' },

  { name: 'BAYSIDE GRAND', x: -56, z: -99, w: 30, d: 14, h: 27, stuccoColor: '#f4eee6', trimColor: '#ffffff', neonColor: '#ff5f00', archetype: 'terracedResort', signFace: 'south' },
  { x: -12, z: -99, w: 28, d: 14, h: 19, stuccoColor: '#f8d8ca', trimColor: '#ffffff', neonColor: '#2de2e6', archetype: 'streamlineDeco' },
  { name: 'MIAMI MARINA', x: 26, z: -99, w: 26, d: 14, h: 24, stuccoColor: '#dcf2ec', trimColor: '#ffffff', neonColor: '#ff5ea8', archetype: 'glassModern', signFace: 'south' },

  { x: -56, z: 99, w: 30, d: 14, h: 20, stuccoColor: '#f6dbd0', trimColor: '#ffffff', neonColor: '#ff5ea8', archetype: 'streamlineDeco' },
  { name: 'SOUTH POINTE', x: -12, z: 99, w: 28, d: 14, h: 29, stuccoColor: '#eef3f8', trimColor: '#ffffff', neonColor: '#2de2e6', archetype: 'glassModern', signFace: 'north' },
  { x: 26, z: 99, w: 24, d: 14, h: 15, stuccoColor: '#f8e6cb', trimColor: '#ffffff', neonColor: '#ff8c38', archetype: 'mediterraneanVilla' },
];

export class Buildings {
  public readonly group = new THREE.Group();

  constructor(physics: PhysicsWorld, textures: ProceduralTextures) {
    this.group.name = 'MiamiBuildings';

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#1f364d',
      roughness: 0.08,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.45,
    });
    const warmLobbyMat = new THREE.MeshStandardMaterial({
      color: '#ffe2ba',
      emissive: '#ffa654',
      emissiveIntensity: 0.72,
      roughness: 0.65,
    });
    const terracottaMat = new THREE.MeshStandardMaterial({
      color: '#c95f3c',
      roughness: 0.78,
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: '#20242c',
      roughness: 0.42,
      metalness: 0.72,
    });
    const roofDeckMat = new THREE.MeshStandardMaterial({
      color: '#5a606c',
      roughness: 0.88,
    });
    const poolWaterMat = new THREE.MeshStandardMaterial({
      color: '#24e0ec',
      emissive: '#0c788a',
      emissiveIntensity: 0.55,
      roughness: 0.12,
      metalness: 0.1,
    });

    for (let i = 0; i < MIAMI_BUILDINGS.length; i++) {
      this.createBuilding(
        MIAMI_BUILDINGS[i],
        i,
        physics,
        textures,
        glassMat,
        warmLobbyMat,
        terracottaMat,
        darkMetalMat,
        roofDeckMat,
        poolWaterMat
      );
    }

    // Iconic glowing "OCEAN DRIVE • SIXT CITY" coastal welcome arch spanning Ocean Drive!
    this.buildOceanDriveArch(physics, textures);

    // Rich sunset Brickell / Downtown Miami skyline silhouettes with glowing penthouse windows
    this.buildDistantSkyline();
  }

  private createBuilding(
    spec: BuildingSpec,
    index: number,
    physics: PhysicsWorld,
    textures: ProceduralTextures,
    glassMat: THREE.Material,
    warmLobbyMat: THREE.Material,
    terracottaMat: THREE.Material,
    darkMetalMat: THREE.Material,
    roofDeckMat: THREE.Material,
    poolWaterMat: THREE.Material
  ): void {
    const bGroup = new THREE.Group();
    const baseY = SIDEWALK_HEIGHT;
    bGroup.position.set(spec.x, baseY, spec.z);

    const cols = Math.max(3, Math.round(spec.w / 3.4));
    const rows = Math.max(3, Math.round((spec.h - 3.8) / 3.1));
    const facadeTex = textures.getFacadeTexture(`b${index}`, spec.stuccoColor, spec.trimColor, cols, rows);

    const facadeMat = new THREE.MeshStandardMaterial({
      map: facadeTex,
      roughness: 0.72,
      metalness: 0.05,
    });
    const stuccoMat = new THREE.MeshStandardMaterial({
      color: spec.stuccoColor,
      roughness: 0.8,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: spec.trimColor,
      roughness: 0.65,
    });
    const neonGlowMat = new THREE.MeshStandardMaterial({
      color: spec.neonColor,
      emissive: spec.neonColor,
      emissiveIntensity: 1.35,
      roughness: 0.25,
    });

    const lobbyH = 3.8;

    // 1. Ground-floor glowing storefront plinth with architectural colonnade pillars
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(spec.w + 0.25, lobbyH, spec.d + 0.25), trimMat);
    plinth.position.y = lobbyH * 0.5;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    bGroup.add(plinth);

    // Warm glowing interior hotel lobby visible behind storefront glass
    const lobbyGlow = new THREE.Mesh(
      new THREE.BoxGeometry(spec.w + 0.28, lobbyH * 0.66, spec.d * 0.8),
      warmLobbyMat
    );
    lobbyGlow.position.y = lobbyH * 0.45;
    bGroup.add(lobbyGlow);

    const lobbyGlowSide = new THREE.Mesh(
      new THREE.BoxGeometry(spec.w * 0.8, lobbyH * 0.66, spec.d + 0.28),
      warmLobbyMat
    );
    lobbyGlowSide.position.y = lobbyH * 0.45;
    bGroup.add(lobbyGlowSide);

    // Tinted storefront mullions & entrance framing
    const shopGlass = new THREE.Mesh(
      new THREE.BoxGeometry(spec.w + 0.34, lobbyH * 0.68, spec.d * 0.78),
      glassMat
    );
    shopGlass.position.y = lobbyH * 0.46;
    bGroup.add(shopGlass);

    // Striped / colorful Miami café awnings
    if (spec.awningColor) {
      const awningMat = new THREE.MeshStandardMaterial({ color: spec.awningColor, roughness: 0.72 });
      for (const side of [-1, 1]) {
        const awning = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.16, spec.d * 0.76), awningMat);
        awning.position.set(side * (spec.w * 0.5 + 0.75), lobbyH - 0.32, 0);
        awning.rotation.z = -side * 0.24;
        awning.castShadow = true;
        bGroup.add(awning);
      }
    }

    // 2. Archetype-specific upper massing & signature Miami architectural silhouette!
    const upperH = spec.h - lobbyH;

    if (spec.archetype === 'streamlineDeco') {
      // Iconic Ocean Drive Streamline Moderne Art Deco Hotel (rounded corners, eyebrows, ziggurat spire, neon tubes!)
      const tower = new THREE.Mesh(new THREE.BoxGeometry(spec.w, upperH, spec.d), [
        facadeMat, facadeMat, roofDeckMat, stuccoMat, facadeMat, facadeMat,
      ]);
      tower.position.y = lobbyH + upperH * 0.5;
      tower.castShadow = true;
      tower.receiveShadow = true;
      bGroup.add(tower);

      // Sculptural rounded Streamline corner cylinders
      const cornerR = 1.25;
      const cornerGeo = new THREE.CylinderGeometry(cornerR, cornerR, upperH + 0.6, 12);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const corner = new THREE.Mesh(cornerGeo, stuccoMat);
          corner.position.set(
            sx * (spec.w * 0.5 - cornerR * 0.32),
            lobbyH + upperH * 0.5 + 0.2,
            sz * (spec.d * 0.5 - cornerR * 0.32)
          );
          corner.castShadow = true;
          bGroup.add(corner);
        }
      }

      // Signature horizontal Art Deco "eyebrow" wrap-around sunshades every floor
      for (let fy = lobbyH + 2.6; fy < spec.h - 0.8; fy += 3.2) {
        const eyebrow = new THREE.Mesh(new THREE.BoxGeometry(spec.w + 1.1, 0.22, spec.d + 1.1), trimMat);
        eyebrow.position.y = fy;
        eyebrow.castShadow = true;
        bGroup.add(eyebrow);
      }

      // Vertical fluted central Art Deco tower fin + glowing pastel neon strips
      const spineW = spec.w * 0.32;
      const spine = new THREE.Mesh(new THREE.BoxGeometry(spec.w + 0.9, upperH + 3.4, spineW), trimMat);
      spine.position.y = lobbyH + upperH * 0.5 + 1.5;
      spine.castShadow = true;
      bGroup.add(spine);

      // Stepped ziggurat rooftop crown + Art Deco chrome spire
      const step1 = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.6, 2.2, spec.d * 0.52), stuccoMat);
      step1.position.y = spec.h + 1.1;
      step1.castShadow = true;
      bGroup.add(step1);

      const step2 = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.34, 2.0, spec.d * 0.32), trimMat);
      step2.position.y = spec.h + 2.9;
      step2.castShadow = true;
      bGroup.add(step2);

      // Glowing Art Deco neon roofline & vertical accent tubes
      const roofNeon = new THREE.Mesh(new THREE.BoxGeometry(spec.w + 1.0, 0.2, spec.d + 1.0), neonGlowMat);
      roofNeon.position.y = spec.h + 0.05;
      bGroup.add(roofNeon);

      const crownNeon = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.38, 0.2, spec.d * 0.36), neonGlowMat);
      crownNeon.position.y = spec.h + 3.85;
      bGroup.add(crownNeon);

      for (const side of [-1, 1]) {
        const vTube = new THREE.Mesh(new THREE.BoxGeometry(0.16, upperH + 2.2, 0.16), neonGlowMat);
        vTube.position.set(side * (spec.w * 0.5 + 0.52), lobbyH + upperH * 0.5 + 1.0, 0);
        bGroup.add(vTube);
      }
    } else if (spec.archetype === 'terracedResort') {
      // Multi-tiered South Beach luxury resort: wide sunlit podium -> recessed sculptural upper tower -> rooftop pool!
      const podiumH = upperH * 0.42;
      const towerH = upperH * 0.58;

      const podium = new THREE.Mesh(new THREE.BoxGeometry(spec.w, podiumH, spec.d), [
        facadeMat, facadeMat, roofDeckMat, stuccoMat, facadeMat, facadeMat,
      ]);
      podium.position.y = lobbyH + podiumH * 0.5;
      podium.castShadow = true;
      podium.receiveShadow = true;
      bGroup.add(podium);

      // Glowing infinity pool & pergola on the setback terrace!
      const terracePool = new THREE.Mesh(
        new THREE.BoxGeometry(spec.w * 0.42, 0.22, spec.d * 0.34),
        poolWaterMat
      );
      terracePool.position.set(spec.w * 0.22, lobbyH + podiumH + 0.16, spec.d * 0.24);
      bGroup.add(terracePool);

      // Recessed slender upper tower
      const tw = spec.w * 0.72;
      const td = spec.d * 0.72;
      const upperTower = new THREE.Mesh(new THREE.BoxGeometry(tw, towerH, td), [
        facadeMat, facadeMat, roofDeckMat, stuccoMat, facadeMat, facadeMat,
      ]);
      upperTower.position.set(-spec.w * 0.08, lobbyH + podiumH + towerH * 0.5, -spec.d * 0.08);
      upperTower.castShadow = true;
      upperTower.receiveShadow = true;
      bGroup.add(upperTower);

      // Wrap-around sculptural white condo balconies
      for (let fy = lobbyH + 3.0; fy < spec.h - 1.0; fy += 3.5) {
        const onUpper = fy > lobbyH + podiumH;
        const bw = onUpper ? tw + 1.5 : spec.w + 1.2;
        const bd = onUpper ? td + 1.5 : spec.d + 1.2;
        const bx = onUpper ? -spec.w * 0.08 : 0;
        const bz = onUpper ? -spec.d * 0.08 : 0;

        const slab = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.24, bd), trimMat);
        slab.position.set(bx, fy, bz);
        slab.castShadow = true;
        bGroup.add(slab);

        const rail = new THREE.Mesh(new THREE.BoxGeometry(bw - 0.12, 0.82, bd - 0.12), glassMat);
        rail.position.set(bx, fy + 0.48, bz);
        bGroup.add(rail);
      }

      // Glowing architectural crown halo
      const crownRing = new THREE.Mesh(new THREE.BoxGeometry(tw + 1.6, 0.22, td + 1.6), neonGlowMat);
      crownRing.position.set(-spec.w * 0.08, spec.h + 0.18, -spec.d * 0.08);
      bGroup.add(crownRing);

      const penthouse = new THREE.Mesh(new THREE.BoxGeometry(tw * 0.65, 2.4, td * 0.6), glassMat);
      penthouse.position.set(-spec.w * 0.08, spec.h + 1.35, -spec.d * 0.08);
      bGroup.add(penthouse);
    } else if (spec.archetype === 'mediterraneanVilla') {
      // Spanish / Española Way Miami Boutique Villa with pitched terracotta roof & bougainvillea balconies!
      const body = new THREE.Mesh(new THREE.BoxGeometry(spec.w, upperH, spec.d), [
        facadeMat, facadeMat, roofDeckMat, stuccoMat, facadeMat, facadeMat,
      ]);
      body.position.y = lobbyH + upperH * 0.5;
      body.castShadow = true;
      body.receiveShadow = true;
      bGroup.add(body);

      // Sculptural pitched hipped terracotta tile roof!
      const roofH = 3.2;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(spec.w, spec.d) * 0.78, roofH, 4), terracottaMat);
      roof.rotation.y = Math.PI * 0.25;
      roof.scale.set(spec.w / Math.max(spec.w, spec.d), 1, spec.d / Math.max(spec.w, spec.d));
      roof.position.y = spec.h + roofH * 0.5 - 0.15;
      roof.castShadow = true;
      bGroup.add(roof);

      // Decorative eaves cornice
      const eave = new THREE.Mesh(new THREE.BoxGeometry(spec.w + 1.1, 0.36, spec.d + 1.1), trimMat);
      eave.position.y = spec.h;
      bGroup.add(eave);

      // Juliet balconies with magenta bougainvillea flower planters
      const flowerMat = new THREE.MeshStandardMaterial({ color: '#e6397a', roughness: 0.75 });
      const leafMat = new THREE.MeshStandardMaterial({ color: '#2b7a44', roughness: 0.8 });
      for (let zOff = -spec.d * 0.28; zOff <= spec.d * 0.28; zOff += spec.d * 0.28) {
        for (const side of [-1, 1]) {
          const bal = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.2, 2.4), trimMat);
          bal.position.set(side * (spec.w * 0.5 + 0.42), lobbyH + 3.0, zOff);
          bGroup.add(bal);

          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.72, 2.35), darkMetalMat);
          rail.position.set(side * (spec.w * 0.5 + 0.42), lobbyH + 3.45, zOff);
          bGroup.add(rail);

          const greenery = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 1.9), leafMat);
          greenery.position.set(side * (spec.w * 0.5 + 0.75), lobbyH + 3.25, zOff);
          bGroup.add(greenery);

          const flowers = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), flowerMat);
          flowers.position.set(side * (spec.w * 0.5 + 0.85), lobbyH + 3.45, zOff + 0.35);
          bGroup.add(flowers);
        }
      }
    } else {
      // Sleek Miami Glass & Cantilevered White Slab Modern Skyrise
      const glassCore = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.9, upperH, spec.d * 0.9), glassMat);
      glassCore.position.y = lobbyH + upperH * 0.5;
      glassCore.castShadow = true;
      glassCore.receiveShadow = true;
      bGroup.add(glassCore);

      // Sculptural offset cantilevered white architectural floor plates (creates eye-catching modern wave facade!)
      let slabIdx = 0;
      for (let fy = lobbyH + 2.8; fy <= spec.h + 0.2; fy += 3.3) {
        const waveOffset = Math.sin(slabIdx * 0.95) * 0.75;
        const slab = new THREE.Mesh(
          new THREE.BoxGeometry(spec.w + 1.2 + Math.abs(waveOffset) * 0.5, 0.38, spec.d + 1.2),
          trimMat
        );
        slab.position.set(waveOffset, fy, 0);
        slab.castShadow = true;
        bGroup.add(slab);
        slabIdx++;
      }

      // Vertical glowing architectural light blade along the front facade
      const lightBlade = new THREE.Mesh(new THREE.BoxGeometry(0.22, upperH + 1.2, 0.35), neonGlowMat);
      lightBlade.position.set(spec.w * 0.48, lobbyH + upperH * 0.5 + 0.6, spec.d * 0.48);
      bGroup.add(lightBlade);

      // Rooftop sky-lounge canopy & illuminated edge
      const skyRoof = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.78, 0.35, spec.d * 0.78), trimMat);
      skyRoof.position.y = spec.h + 2.6;
      skyRoof.castShadow = true;
      bGroup.add(skyRoof);

      const skyNeon = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.8, 0.18, spec.d * 0.8), neonGlowMat);
      skyNeon.position.y = spec.h + 2.4;
      bGroup.add(skyNeon);

      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 2.5, 8), darkMetalMat);
          p.position.set(sx * spec.w * 0.32, spec.h + 1.25, sz * spec.d * 0.32);
          bGroup.add(p);
        }
      }
    }

    // 3. Classic Glowing Vertical / Horizontal Miami Hotel Marquee Sign
    if (spec.name && spec.signFace) {
      const signTex = textures.getHotelSignTexture(spec.name, '#141724', spec.neonColor);
      const signMat = new THREE.MeshStandardMaterial({
        map: signTex,
        emissiveMap: signTex,
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: 1.05,
        roughness: 0.25,
      });
      const signW = Math.min(spec.w, spec.d) * 0.66;
      const sign = new THREE.Mesh(new THREE.BoxGeometry(signW, 1.65, 0.34), signMat);
      const signY = lobbyH + 1.55;

      if (spec.signFace === 'east') {
        sign.rotation.y = Math.PI * 0.5;
        sign.position.set(spec.w * 0.5 + 0.55, signY, 0);
      } else if (spec.signFace === 'west') {
        sign.rotation.y = -Math.PI * 0.5;
        sign.position.set(-spec.w * 0.5 - 0.55, signY, 0);
      } else if (spec.signFace === 'south') {
        sign.position.set(0, signY, spec.d * 0.5 + 0.55);
      } else {
        sign.rotation.y = Math.PI;
        sign.position.set(0, signY, -spec.d * 0.5 - 0.55);
      }
      bGroup.add(sign);
    }

    // 4. Ocean Drive Sidewalk Café Seating outside prime Oceanfront Art Deco hotels!
    if (spec.cafeSide === 'east') {
      this.addSidewalkCafe(bGroup, spec.w * 0.5 + 2.4, spec.d, spec.awningColor ?? '#ff5f00');
    }

    this.group.add(bGroup);

    // 5. Simplified solid Rapier box collider
    if (spec.hasCollider !== false) {
      physics.addStaticBox(
        spec.x,
        baseY + spec.h * 0.5,
        spec.z,
        spec.w * 0.5 + 0.2,
        spec.h * 0.5,
        spec.d * 0.5 + 0.2,
        0.6,
        0.05
      );
    }
  }

  private addSidewalkCafe(parent: THREE.Group, localX: number, buildingDepth: number, color: string): void {
    const tableMat = new THREE.MeshStandardMaterial({ color: '#f5f0e8', roughness: 0.65 });
    const poleMat = new THREE.MeshStandardMaterial({ color: '#2b2f38', roughness: 0.4, metalness: 0.7 });
    const umbMat = new THREE.MeshStandardMaterial({ color, roughness: 0.72, side: THREE.DoubleSide });
    const bulbMat = new THREE.MeshStandardMaterial({
      color: '#ffe8ba',
      emissive: '#ffaa4d',
      emissiveIntensity: 1.8,
    });

    for (let z = -buildingDepth * 0.34; z <= buildingDepth * 0.34; z += 5.2) {
      const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.07, 12), tableMat);
      tableTop.position.set(localX, 0.78, z);
      tableTop.castShadow = true;
      parent.add(tableTop);

      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.78, 8), poleMat);
      leg.position.set(localX, 0.39, z);
      parent.add(leg);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.5, 6), poleMat);
      pole.position.set(localX, 1.25, z);
      parent.add(pole);

      const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.3, 0.42, 8, 1, true), umbMat);
      canopy.position.set(localX, 2.55, z);
      canopy.castShadow = true;
      parent.add(canopy);

      const glow = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), bulbMat);
      glow.position.set(localX, 2.28, z);
      parent.add(glow);
    }
  }

  private buildOceanDriveArch(physics: PhysicsWorld, textures: ProceduralTextures): void {
    // Iconic glowing Miami Beach Art Deco archway spanning Ocean Drive at Z = +10!
    const centerX = 40;
    const archZ = 10;
    const span = 16.4;
    const height = 8.4;

    const archGroup = new THREE.Group();
    archGroup.position.set(centerX, 0, archZ);

    const whiteDecoMat = new THREE.MeshStandardMaterial({ color: '#f7efe6', roughness: 0.6 });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#161820', roughness: 0.4, metalness: 0.5 });
    const neonAqua = new THREE.MeshStandardMaterial({
      color: '#2de2e6',
      emissive: '#2de2e6',
      emissiveIntensity: 1.5,
    });
    const neonOrange = new THREE.MeshStandardMaterial({
      color: '#ff5f00',
      emissive: '#ff5f00',
      emissiveIntensity: 1.5,
    });

    // Twin Art Deco fluted pylons on the sidewalks (clear of the 14m road!)
    for (const sx of [-1, 1]) {
      const px = sx * (span * 0.5);
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(1.3, height, 1.5), whiteDecoMat);
      pylon.position.set(px, height * 0.5, 0);
      pylon.castShadow = true;
      archGroup.add(pylon);

      const accent = new THREE.Mesh(new THREE.BoxGeometry(0.18, height - 1.2, 1.62), neonAqua);
      accent.position.set(px - sx * 0.55, height * 0.5, 0);
      archGroup.add(accent);

      physics.addStaticBox(centerX + px, height * 0.5, archZ, 0.72, height * 0.5, 0.8);
    }

    // Overhead beam & glowing "SIXT CITY • OCEAN DRIVE" banner
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 1.8, 1.8, 1.1), darkMat);
    beam.position.set(0, height - 0.3, 0);
    beam.castShadow = true;
    archGroup.add(beam);

    const trimTop = new THREE.Mesh(new THREE.BoxGeometry(span + 2.0, 0.22, 1.25), neonOrange);
    trimTop.position.set(0, height + 0.65, 0);
    archGroup.add(trimTop);

    const trimBot = new THREE.Mesh(new THREE.BoxGeometry(span + 1.6, 0.16, 1.2), neonAqua);
    trimBot.position.set(0, height - 1.25, 0);
    archGroup.add(trimBot);

    const signTex = textures.getSixtSignTexture('OCEAN DRIVE', 'SIXT CITY  •  MIAMI BEACH', true);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: new THREE.Color('#ff8e42'),
      emissiveIntensity: 0.9,
      roughness: 0.3,
    });
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(11.6, 1.55, 1.18), [
      darkMat, darkMat, darkMat, darkMat, signMat, signMat,
    ]);
    signBoard.position.set(0, height - 0.3, 0);
    archGroup.add(signBoard);

    this.group.add(archGroup);
  }

  private buildDistantSkyline(): void {
    // Stylized Miami Brickell / Downtown skyline across the bay with glowing sunset crown lights!
    const mat = new THREE.MeshStandardMaterial({
      color: '#463559',
      roughness: 0.82,
      metalness: 0.15,
    });
    const glowPink = new THREE.MeshStandardMaterial({
      color: '#ff6ba8',
      emissive: '#ff4f9a',
      emissiveIntensity: 1.3,
    });
    const glowGold = new THREE.MeshStandardMaterial({
      color: '#ffaa5c',
      emissive: '#ff8a3d',
      emissiveIntensity: 1.2,
    });

    const towers: Array<[number, number, number, number, number, boolean]> = [
      [-180, -110, 18, 56, 18, false],
      [-190, -68, 22, 84, 22, true],
      [-174, -22, 18, 66, 20, false],
      [-196, 18, 24, 98, 24, true],
      [-176, 62, 18, 72, 18, false],
      [-186, 108, 20, 54, 20, true],
      [-152, -148, 22, 52, 18, false],
      [-152, 148, 22, 48, 18, true],
    ];

    for (const [x, z, w, h, d, isPink] of towers) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, h * 0.5 - 2, z);
      this.group.add(m);

      // Stepped skyscraper spire + subtle glowing sunset crown
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.65, 6, d * 0.65), mat);
      cap.position.set(x, h + 1, z);
      this.group.add(cap);

      const crown = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.9, d + 0.6), isPink ? glowPink : glowGold);
      crown.position.set(x, h - 2.5, z);
      this.group.add(crown);
    }
  }
}
