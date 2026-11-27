import * as THREE from 'three';
import { COASTAL_ZONES, createSeededRandom, SIDEWALK_HEIGHT, WORLD_BOUNDS } from '../config/worldLayout';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { ProceduralTextures } from '../engine/ProceduralTextures';
import { SUN_DIRECTION } from '../engine/RendererManager';

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    float distFromShore = max(0.0, worldPos.x - 86.0);
    float swellAmp = clamp(distFromShore * 0.017, 0.045, 0.40);

    float w1 = sin(worldPos.x * 0.13 - uTime * 1.45 + worldPos.z * 0.04) * swellAmp;
    float w2 = cos(worldPos.z * 0.10 + uTime * 1.15 - worldPos.x * 0.08) * (swellAmp * 0.55);
    float w3 = sin((worldPos.x + worldPos.z) * 0.24 - uTime * 2.15) * (swellAmp * 0.24);

    float h = w1 + w2 + w3;
    worldPos.y += h;
    vWorldPos = worldPos.xyz;
    vWaveHeight = h;

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    float x = vWorldPos.x;
    float z = vWorldPos.z;

    // Rich animated multi-scale ocean wave normals
    float nx = cos(x * 0.13 - uTime * 1.45 + z * 0.04) * 0.20
             + cos(x * 0.36 - uTime * 2.45 - z * 0.22) * 0.10
             + sin(z * 0.55 + uTime * 1.95 + x * 0.33) * 0.06;
    float nz = -sin(z * 0.10 + uTime * 1.15 - x * 0.08) * 0.15
             + sin(z * 0.44 + uTime * 2.15 + x * 0.19) * 0.09;
    vec3 N = normalize(vec3(-nx, 1.0, -nz));
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Crystal Miami Beach turquoise shallows -> vivid emerald-teal -> twilight cobalt
    float shoreDist = clamp((x - 88.0) / 56.0, 0.0, 1.0);
    vec3 shallowTurquoise = vec3(0.10, 0.78, 0.76);
    vec3 midTeal          = vec3(0.05, 0.45, 0.60);
    vec3 deepTwilight     = vec3(0.06, 0.18, 0.36);

    vec3 waterCol = mix(shallowTurquoise, midTeal, smoothstep(0.0, 0.42, shoreDist));
    waterCol = mix(waterCol, deepTwilight, smoothstep(0.34, 1.0, shoreDist));

    // Glowing turquoise subsurface scatter through backlit sunset wave crests
    waterCol += vec3(0.10, 0.42, 0.38) * smoothstep(0.02, 0.30, vWaveHeight);

    // Rich GTA sunset sky reflection (flamingo pink, warm peach & violet dusk)
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    vec3 sunsetSkyRefl = mix(
      vec3(1.00, 0.52, 0.48),
      vec3(0.46, 0.28, 0.58),
      clamp(V.y * 1.6, 0.0, 1.0)
    );
    waterCol = mix(waterCol, sunsetSkyRefl, clamp(fresnel * 0.80, 0.0, 0.82));

    // Shimmering golden-pink sunset glint path across water ripples
    vec3 H = normalize(L + V);
    float specBroad = pow(max(dot(N, H), 0.0), 32.0);
    float specSharp = pow(max(dot(N, H), 0.0), 220.0);
    waterCol += vec3(1.0, 0.64, 0.38) * specBroad * 0.65;
    waterCol += vec3(1.6, 1.25, 0.88) * specSharp * 1.35;

    // Secondary eastern sunset reflection shimmer so ocean sparkles even looking east
    vec3 eastGlintDir = normalize(vec3(0.85, 0.26, -0.25));
    vec3 H2 = normalize(eastGlintDir + V);
    waterCol += vec3(1.0, 0.56, 0.58) * pow(max(dot(N, H2), 0.0), 48.0) * 0.45;

    // Animated frothy rolling surf waves & wet shoreline foam
    float wavePhase = x * 0.62 - uTime * 2.35 + sin(z * 0.13 + uTime * 0.75) * 1.7;
    float foamWave = sin(wavePhase);
    float foamWave2 = sin(wavePhase * 1.8 - 1.2);
    float shoreBand = 1.0 - smoothstep(88.0, 99.0, x);
    float surfLine = smoothstep(0.42, 0.94, foamWave) * shoreBand;
    float surfLine2 = smoothstep(0.60, 0.96, foamWave2) * (1.0 - smoothstep(88.0, 94.5, x));
    float edgeFoam = 1.0 - smoothstep(88.0, 90.6, x);
    float foamMask = clamp(max(max(surfLine * 0.85, surfLine2 * 0.55), edgeFoam * 0.92), 0.0, 1.0);
    vec3 foamCol = vec3(1.0, 0.92, 0.88);
    waterCol = mix(waterCol, foamCol, foamMask);

    // Dreamy pink-peach horizon atmospheric fade
    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    waterCol = mix(waterCol, uFogColor, fogFactor * 0.94);

    float alpha = smoothstep(87.0, 89.2, x);
    gl_FragColor = vec4(waterCol, clamp(alpha, 0.74, 0.97));
  }
`;

interface FloatingBoat {
  mesh: THREE.Group;
  baseY: number;
  phase: number;
}

interface CirclingBird {
  mesh: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  centerX: number;
  centerZ: number;
  radius: number;
  altitude: number;
  speed: number;
  phase: number;
}

export class BeachAndOcean {
  public readonly group = new THREE.Group();
  private readonly oceanUniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uFogColor: { value: THREE.Color };
    uFogNear: { value: number };
    uFogFar: { value: number };
  };
  private readonly boats: FloatingBoat[] = [];
  private readonly birds: CirclingBird[] = [];

  constructor(physics: PhysicsWorld, textures: ProceduralTextures) {
    this.group.name = 'BeachAndOcean';

    this.oceanUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIRECTION.clone() },
      uFogColor: { value: new THREE.Color('#df8378') },
      uFogNear: { value: 150 },
      uFogFar: { value: 440 },
    };

    this.buildPromenade(physics, textures);
    this.buildSandyBeach(physics, textures);
    this.buildOcean();
    this.buildSunsetPier(physics);
    this.buildTikiBeachClub(physics);
    this.buildBeachProps(physics);
    this.buildOffshoreYachts();
    this.buildSunsetSeagulls();
    this.buildWorldBoundaries(physics);
  }

  private buildPromenade(physics: PhysicsWorld, textures: ProceduralTextures): void {
    const promW = COASTAL_ZONES.promenadeMaxX - COASTAL_ZONES.promenadeMinX;
    const promLen = 220;
    const cx = (COASTAL_ZONES.promenadeMinX + COASTAL_ZONES.promenadeMaxX) * 0.5;

    const promMat = new THREE.MeshStandardMaterial({
      map: textures.getPromenadeTexture(),
      roughness: 0.8,
      metalness: 0.04,
    });
    const edgeMat = new THREE.MeshStandardMaterial({
      color: '#d4c2aa',
      roughness: 0.85,
    });

    const board = new THREE.Mesh(
      new THREE.BoxGeometry(promW, SIDEWALK_HEIGHT, promLen),
      [edgeMat, edgeMat, promMat, edgeMat, edgeMat, edgeMat]
    );
    board.position.set(cx, SIDEWALK_HEIGHT * 0.5, 0);
    board.receiveShadow = true;
    this.group.add(board);

    physics.addStaticBox(
      cx,
      SIDEWALK_HEIGHT * 0.42,
      0,
      promW * 0.5,
      SIDEWALK_HEIGHT * 0.42,
      promLen * 0.5,
      0.9,
      0.02
    );

    // Coral-stone coastal seawall with warm bollard glow lights and wide beach access openings
    const wallMat = new THREE.MeshStandardMaterial({ color: '#e5d3be', roughness: 0.78 });
    const capMat = new THREE.MeshStandardMaterial({ color: '#f3e7d8', roughness: 0.7 });
    const bollardGlowMat = new THREE.MeshStandardMaterial({
      color: '#ffdfaa',
      emissive: '#ff944d',
      emissiveIntensity: 1.6,
    });

    const segments: Array<[number, number]> = [
      [-108, -68],
      [-58, -12],
      [-4, 34],
      [42, 82],
      [90, 108],
    ];
    for (const [zMin, zMax] of segments) {
      const len = zMax - zMin;
      const midZ = (zMin + zMax) * 0.5;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.72, len), wallMat);
      wall.position.set(COASTAL_ZONES.promenadeMaxX - 0.3, 0.42, midZ);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.group.add(wall);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.1, len + 0.1), capMat);
      cap.position.set(COASTAL_ZONES.promenadeMaxX - 0.3, 0.82, midZ);
      cap.castShadow = true;
      this.group.add(cap);

      // Warm glowing coastal pier posts at opening ends
      for (const ez of [zMin + 0.35, zMax - 0.35]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.05, 0.68), capMat);
        post.position.set(COASTAL_ZONES.promenadeMaxX - 0.3, 0.58, ez);
        post.castShadow = true;
        this.group.add(post);

        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.46), bollardGlowMat);
        lamp.position.set(COASTAL_ZONES.promenadeMaxX - 0.3, 1.18, ez);
        this.group.add(lamp);
      }

      physics.addStaticBox(COASTAL_ZONES.promenadeMaxX - 0.3, 0.42, midZ, 0.3, 0.45, len * 0.5);
    }
  }

  private buildSandyBeach(physics: PhysicsWorld, textures: ProceduralTextures): void {
    const width = 48;
    const length = 260;
    const geo = new THREE.PlaneGeometry(width, length, 24, 42);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const t = (lx + width * 0.5) / width;
      const dune = Math.sin(lz * 0.08) * 0.09 * (1 - t) + Math.cos(lx * 0.24 + lz * 0.05) * 0.04;
      const y = 0.14 * (1 - t) - 0.62 * t + dune;
      pos.setY(i, y);
    }
    geo.computeVertexNormals();

    const sandMat = new THREE.MeshStandardMaterial({
      map: textures.getSandTexture(),
      roughness: 0.92,
      metalness: 0.0,
    });
    const beachMesh = new THREE.Mesh(geo, sandMat);
    beachMesh.position.set(55.5 + width * 0.5, 0, 0);
    beachMesh.receiveShadow = true;
    this.group.add(beachMesh);

    // Wet reflective sunset sand sheen strip right along the lapping water's edge!
    const wetSandMat = new THREE.MeshStandardMaterial({
      color: '#a88462',
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.62,
    });
    const wetStrip = new THREE.Mesh(new THREE.PlaneGeometry(7.5, length), wetSandMat);
    wetStrip.rotation.x = -Math.PI / 2;
    wetStrip.rotation.z = 0;
    wetStrip.position.set(86.2, -0.31, 0);
    this.group.add(wetStrip);

    // Matching sloped Rapier physics collider for drivable & walkable beach sand
    const slopeAngle = Math.atan2(-0.62 - 0.14, width);
    const desc = physics.rapier.ColliderDesc.cuboid(width * 0.5, 0.5, length * 0.5)
      .setTranslation(55.5 + width * 0.5, -0.74, 0)
      .setRotation({ x: 0, y: 0, z: Math.sin(slopeAngle * 0.5), w: Math.cos(slopeAngle * 0.5) })
      .setFriction(0.95)
      .setRestitution(0.02);
    physics.world.createCollider(desc);
  }

  private buildOcean(): void {
    const oceanGeo = new THREE.PlaneGeometry(360, 720, 100, 128);
    oceanGeo.rotateX(-Math.PI / 2);

    const oceanMat = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      uniforms: this.oceanUniforms,
      transparent: true,
      depthWrite: true,
    });

    const ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.position.set(86 + 180, -0.22, 0);
    this.group.add(ocean);
  }

  private buildSunsetPier(physics: PhysicsWorld): void {
    // Iconic Miami wooden sunset boardwalk pier extending from the beach out over the turquoise surf!
    const pierZ = -63;
    const startX = 56;
    const endX = 114;
    const len = endX - startX;
    const deckY = 1.45;
    const pierW = 5.4;

    const woodDeckMat = new THREE.MeshStandardMaterial({ color: '#9c714d', roughness: 0.86 });
    const darkWoodMat = new THREE.MeshStandardMaterial({ color: '#614632', roughness: 0.92 });
    const lanternGlow = new THREE.MeshStandardMaterial({
      color: '#ffe6b8',
      emissive: '#ff9944',
      emissiveIntensity: 2.1,
    });
    const gazeboRoofMat = new THREE.MeshStandardMaterial({ color: '#e65b3c', roughness: 0.72 });

    const pierGroup = new THREE.Group();

    // Access ramp from promenade (X=55.5, Y=0.16) up onto pier deck (X=64, Y=1.45)
    const rampLen = 8.8;
    const rampAngle = Math.atan2(deckY - 0.16, 8.2);
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(rampLen, 0.24, pierW), woodDeckMat);
    ramp.position.set(startX + 4.1, (deckY + 0.16) * 0.5, pierZ);
    ramp.rotation.z = rampAngle;
    ramp.castShadow = true;
    ramp.receiveShadow = true;
    pierGroup.add(ramp);

    // Main pier deck
    const mainLen = len - 8;
    const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(mainLen, 0.28, pierW), woodDeckMat);
    mainDeck.position.set(startX + 8 + mainLen * 0.5, deckY, pierZ);
    mainDeck.castShadow = true;
    mainDeck.receiveShadow = true;
    pierGroup.add(mainDeck);

    // Side rails, support pilings, and warm glowing sunset pier lanterns
    for (let x = startX + 9; x <= endX - 2; x += 6) {
      for (const sz of [-1, 1]) {
        const pz = pierZ + sz * (pierW * 0.5 - 0.22);
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 3.8, 8), darkWoodMat);
        piling.position.set(x, deckY - 1.1, pz);
        piling.castShadow = true;
        pierGroup.add(piling);

        if ((x - startX) % 12 === 9) {
          const lampPost = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.5, 6), darkWoodMat);
          lampPost.position.set(x, deckY + 1.4, pz);
          pierGroup.add(lampPost);

          const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), lanternGlow);
          bulb.position.set(x, deckY + 2.2, pz);
          pierGroup.add(bulb);
        }
      }
    }

    // Horizontal guard rails
    for (const sz of [-1, 1]) {
      const pz = pierZ + sz * (pierW * 0.5 - 0.22);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(mainLen, 0.1, 0.12), darkWoodMat);
      rail.position.set(startX + 8 + mainLen * 0.5, deckY + 0.95, pz);
      pierGroup.add(rail);
    }

    // Sunset Lookout Pavilion Gazebo at the ocean tip of the pier!
    const tipX = endX - 3.2;
    const tipDeck = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.4, 0.3, 8), woodDeckMat);
    tipDeck.position.set(tipX, deckY + 0.02, pierZ);
    tipDeck.castShadow = true;
    pierGroup.add(tipDeck);

    for (let a = 0; a < 4; a++) {
      const ang = (a / 4) * Math.PI * 2 + Math.PI * 0.25;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 3.4, 8), darkWoodMat);
      col.position.set(tipX + Math.cos(ang) * 3.1, deckY + 1.7, pierZ + Math.sin(ang) * 3.1);
      col.castShadow = true;
      pierGroup.add(col);
    }
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.8, 1.7, 8), gazeboRoofMat);
    roof.position.set(tipX, deckY + 4.1, pierZ);
    roof.castShadow = true;
    pierGroup.add(roof);

    const gazeboLantern = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), lanternGlow);
    gazeboLantern.position.set(tipX, deckY + 3.0, pierZ);
    pierGroup.add(gazeboLantern);

    this.group.add(pierGroup);

    // Solid walkable physics colliders up to the shoreline boundary
    physics.addStaticBox(startX + 8 + 18, deckY - 0.08, pierZ, 18, 0.18, pierW * 0.5);
  }

  private buildTikiBeachClub(physics: PhysicsWorld): void {
    // Chic Vice-City Sunset Beach Club & Tiki Bar right on the sand (X = 63, Z = 26)
    const cx = 63.5;
    const cz = 26;
    const groundY = 0.14 - ((cx - 55.5) / 48) * 0.76;

    const club = new THREE.Group();
    club.position.set(cx, groundY, cz);

    const bambooMat = new THREE.MeshStandardMaterial({ color: '#b58450', roughness: 0.85 });
    const thatchMat = new THREE.MeshStandardMaterial({ color: '#c7a467', roughness: 0.94 });
    const deckMat = new THREE.MeshStandardMaterial({ color: '#a87c54', roughness: 0.85 });
    const neonCoralMat = new THREE.MeshStandardMaterial({
      color: '#ff6b81',
      emissive: '#ff477e',
      emissiveIntensity: 1.5,
    });
    const warmBulbMat = new THREE.MeshStandardMaterial({
      color: '#fff0c2',
      emissive: '#ffb84d',
      emissiveIntensity: 2.0,
    });

    // Raised wooden beach deck
    const deck = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.25, 11.0), deckMat);
    deck.position.y = 0.12;
    deck.receiveShadow = true;
    club.add(deck);

    // 4 bamboo corner posts + palapa thatched pavilion roof
    for (const px of [-3.4, 3.4]) {
      for (const pz of [-4.4, 4.4]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.4, 8), bambooMat);
        post.position.set(px, 1.75, pz);
        post.castShadow = true;
        club.add(post);
      }
    }

    const roof = new THREE.Mesh(new THREE.ConeGeometry(6.6, 2.3, 4), thatchMat);
    roof.rotation.y = Math.PI * 0.25;
    roof.position.y = 4.45;
    roof.scale.set(1.0, 1.0, 1.28);
    roof.castShadow = true;
    club.add(roof);

    // Tiki Bar counter with glowing Vice-pink neon under-bar accent
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.15, 5.4), bambooMat);
    bar.position.set(-1.2, 0.8, 0);
    bar.castShadow = true;
    club.add(bar);

    const neonBar = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.12, 5.45), neonCoralMat);
    neonBar.position.set(-1.2, 1.28, 0);
    club.add(neonBar);

    // Warm glowing fairy bulbs along the cabana eaves
    for (let z = -4.2; z <= 4.2; z += 1.4) {
      for (const sx of [-3.5, 3.5]) {
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 6), warmBulbMat);
        bulb.position.set(sx, 3.3, z);
        club.add(bulb);
      }
    }

    // Colorful surfboards standing upright beside the beach club!
    const boardColors = ['#ff5f00', '#22d3ee', '#ff6b81', '#facc15'];
    for (let i = 0; i < boardColors.length; i++) {
      const bMat = new THREE.MeshStandardMaterial({
        color: boardColors[i],
        roughness: 0.28,
        metalness: 0.12,
      });
      const board = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 1.55, 6, 10), bMat);
      board.scale.set(0.28, 1, 1);
      board.position.set(3.2, 1.1, -3.2 + i * 0.72);
      board.rotation.z = 0.14;
      board.castShadow = true;
      club.add(board);
    }

    this.group.add(club);
    physics.addStaticBox(cx - 1.2, groundY + 1.2, cz, 1.2, 1.2, 2.9);
  }

  private buildBeachProps(physics: PhysicsWorld): void {
    const rand = createSeededRandom(2026);
    const umbrellaColors = ['#ff5f00', '#22d3ee', '#f7b731', '#ff6b81', '#ffffff', '#20c997'];
    const poleMat = new THREE.MeshStandardMaterial({ color: '#e6dccf', roughness: 0.5, metalness: 0.25 });
    const woodMat = new THREE.MeshStandardMaterial({ color: '#c48f5a', roughness: 0.8 });
    const cushionMat = new THREE.MeshStandardMaterial({ color: '#f7f3eb', roughness: 0.85 });

    const poleGeo = new THREE.CylinderGeometry(0.045, 0.045, 2.35, 8);
    const canopyGeo = new THREE.ConeGeometry(1.58, 0.54, 8, 1, true);
    const loungerBaseGeo = new THREE.BoxGeometry(0.75, 0.18, 1.9);
    const loungerBackGeo = new THREE.BoxGeometry(0.75, 0.12, 0.68);

    // Scenic beach umbrellas + sun loungers along South Beach
    const rowsZ = [-86, -42, -26, -10, 12, 44, 60, 76, 90];
    for (let i = 0; i < rowsZ.length; i++) {
      const baseZ = rowsZ[i];
      for (const bx of [66, 77]) {
        if (bx > 72 && Math.abs(baseZ - 2) < 14) continue;
        if (bx < 71 && Math.abs(baseZ - 26) < 14) continue;

        const x = bx + (rand() - 0.5) * 2.2;
        const z = baseZ + (rand() - 0.5) * 2.6;
        const groundY = 0.14 - ((x - 55.5) / 48) * 0.76;

        const setGroup = new THREE.Group();
        setGroup.position.set(x, groundY, z);

        const col = umbrellaColors[(i + (bx > 70 ? 2 : 0)) % umbrellaColors.length];
        const canopyMat = new THREE.MeshStandardMaterial({
          color: col,
          roughness: 0.68,
          side: THREE.DoubleSide,
        });
        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.y = 1.15;
        pole.rotation.z = 0.09 * (rand() - 0.5);
        pole.castShadow = true;
        setGroup.add(pole);

        const canopy = new THREE.Mesh(canopyGeo, canopyMat);
        canopy.position.y = 2.28;
        canopy.castShadow = true;
        setGroup.add(canopy);

        for (const offsetZ of [-1.05, 1.05]) {
          const lounger = new THREE.Group();
          lounger.position.set(0.55, 0.18, offsetZ);
          lounger.rotation.y = Math.PI * 0.5;
          const base = new THREE.Mesh(loungerBaseGeo, woodMat);
          base.castShadow = true;
          lounger.add(base);
          const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.08, 1.78), cushionMat);
          cushion.position.y = 0.11;
          lounger.add(cushion);
          const back = new THREE.Mesh(loungerBackGeo, cushionMat);
          back.position.set(0, 0.34, -0.68);
          back.rotation.x = 0.52;
          lounger.add(back);
          setGroup.add(lounger);
        }

        this.group.add(setGroup);
      }
    }

    // Beach Volleyball Court (X = 72, Z = -22)
    this.buildVolleyballCourt(72, -22);

    // TWO iconic Art Deco Miami Beach Lifeguard Towers!
    this.buildLifeguardTower(physics, 76, -0.18, 2, '#32d2d6', '#ff5f00');
    this.buildLifeguardTower(physics, 75, -0.16, -48, '#ff7aa2', '#ffffff');

    // Shoreline wooden pilings
    const pilingGeo = new THREE.CylinderGeometry(0.18, 0.21, 2.8, 8);
    const pilingMat = new THREE.MeshStandardMaterial({ color: '#6b5340', roughness: 0.9 });
    for (let z = -96; z <= 96; z += 18) {
      if (Math.abs(z - -63) < 10) continue;
      const piling = new THREE.Mesh(pilingGeo, pilingMat);
      piling.position.set(95.5, 0.25, z);
      piling.castShadow = true;
      this.group.add(piling);
    }
  }

  private buildVolleyballCourt(cx: number, cz: number): void {
    const groundY = 0.14 - ((cx - 55.5) / 48) * 0.76;
    const court = new THREE.Group();
    court.position.set(cx, groundY, cz);

    const postMat = new THREE.MeshStandardMaterial({ color: '#f0ece6', roughness: 0.6 });
    const netMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const tapeMat = new THREE.MeshStandardMaterial({ color: '#ff5f00', roughness: 0.6 });

    for (const sz of [-4.2, 4.2]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.7, 8), postMat);
      post.position.set(0, 1.35, sz);
      post.castShadow = true;
      court.add(post);
    }
    const net = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.95), netMat);
    net.scale.x = 138;
    net.rotation.y = Math.PI * 0.5;
    net.position.set(0, 2.1, 0);
    court.add(net);

    const topTape = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 8.4), tapeMat);
    topTape.position.set(0, 2.58, 0);
    court.add(topTape);

    this.group.add(court);
  }

  private buildLifeguardTower(
    physics: PhysicsWorld,
    x: number,
    y: number,
    z: number,
    cabinColor: string,
    accentColor: string
  ): void {
    const tower = new THREE.Group();
    tower.position.set(x, y, z);

    const stiltMat = new THREE.MeshStandardMaterial({ color: '#efe9df', roughness: 0.78 });
    const cabinMat = new THREE.MeshStandardMaterial({ color: cabinColor, roughness: 0.58 });
    const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.45 });
    const roofMat = new THREE.MeshStandardMaterial({ color: '#fff8ef', roughness: 0.65 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#1b3145',
      roughness: 0.14,
      metalness: 0.25,
      clearcoat: 0.9,
    });

    for (const sx of [-1.35, 1.35]) {
      for (const sz of [-1.35, 1.35]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.5, 0.22), stiltMat);
        leg.position.set(sx, 1.25, sz);
        leg.castShadow = true;
        tower.add(leg);
      }
    }

    const deck = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.22, 3.8), stiltMat);
    deck.position.y = 2.4;
    deck.castShadow = true;
    deck.receiveShadow = true;
    tower.add(deck);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.35, 2.5), cabinMat);
    cabin.position.y = 3.65;
    cabin.castShadow = true;
    tower.add(cabin);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.36, 2.58), accentMat);
    stripe.position.y = 3.05;
    tower.add(stripe);

    const win = new THREE.Mesh(new THREE.BoxGeometry(2.54, 0.78, 2.54), glassMat);
    win.position.y = 3.92;
    tower.add(win);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.22, 3.6), roofMat);
    roof.position.y = 5.02;
    roof.rotation.z = -0.12;
    roof.castShadow = true;
    tower.add(roof);

    const ramp = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.16, 1.2), stiltMat);
    ramp.position.set(-3.4, 1.22, 0);
    ramp.rotation.z = 0.62;
    ramp.castShadow = true;
    tower.add(ramp);

    this.group.add(tower);
    physics.addStaticBox(x, y + 2.4, z, 1.9, 2.4, 1.9);
  }

  private buildOffshoreYachts(): void {
    // Luxury Miami superyacht + classic sunset sailboats gently bobbing offshore!
    const hullWhite = new THREE.MeshStandardMaterial({ color: '#f7f5f2', roughness: 0.24, metalness: 0.15 });
    const deckTeak = new THREE.MeshStandardMaterial({ color: '#b8824e', roughness: 0.75 });
    const glassDark = new THREE.MeshPhysicalMaterial({ color: '#142030', roughness: 0.1, clearcoat: 1.0 });
    const warmLight = new THREE.MeshStandardMaterial({
      color: '#ffe0a8',
      emissive: '#ffaa55',
      emissiveIntensity: 1.7,
    });
    const sailMat = new THREE.MeshStandardMaterial({
      color: '#fff4e6',
      roughness: 0.8,
      side: THREE.DoubleSide,
    });

    // 1. Luxury Miami Superyacht anchored at (X = 148, Z = 16)
    const yacht = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(5.8, 2.4, 21.0), hullWhite);
    hull.position.y = 0.8;
    yacht.add(hull);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(3.2, 6.0, 4), hullWhite);
    bow.rotation.x = Math.PI * 0.5;
    bow.rotation.y = Math.PI * 0.25;
    bow.position.set(0, 0.9, 13.0);
    yacht.add(bow);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.25, 19.2), deckTeak);
    deck.position.y = 2.05;
    yacht.add(deck);
    const cabin1 = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.0, 11.5), hullWhite);
    cabin1.position.set(0, 3.1, -0.5);
    yacht.add(cabin1);
    const cabinGlass = new THREE.Mesh(new THREE.BoxGeometry(4.52, 0.95, 9.2), glassDark);
    cabinGlass.position.set(0, 3.3, 0.2);
    yacht.add(cabinGlass);
    const flybridge = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.5, 6.2), hullWhite);
    flybridge.position.set(0, 4.8, -1.6);
    yacht.add(flybridge);
    const lightStrip = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.14, 10.2), warmLight);
    lightStrip.position.set(0, 2.25, -0.5);
    yacht.add(lightStrip);

    yacht.position.set(148, -0.1, 18);
    yacht.rotation.y = 0.28;
    this.group.add(yacht);
    this.boats.push({ mesh: yacht, baseY: -0.1, phase: 0 });

    // 2. Two graceful sunset sailboats offshore
    const sailCoords: Array<[number, number, number]> = [
      [132, -52, -0.35],
      [165, 76, 0.45],
    ];
    for (let i = 0; i < sailCoords.length; i++) {
      const [bx, bz, rot] = sailCoords[i];
      const boat = new THREE.Group();
      const bHull = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.2, 9.2), hullWhite);
      bHull.position.y = 0.45;
      boat.add(bHull);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 11.5, 6), hullWhite);
      mast.position.set(0, 6.4, 0.4);
      boat.add(mast);

      const sailGeo = new THREE.BufferGeometry();
      sailGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([0, 1.8, 0.3, 0, 11.8, 0.3, 0, 2.2, -4.4], 3)
      );
      sailGeo.computeVertexNormals();
      const mainSail = new THREE.Mesh(sailGeo, sailMat);
      boat.add(mainSail);

      boat.position.set(bx, -0.15, bz);
      boat.rotation.y = rot;
      this.group.add(boat);
      this.boats.push({ mesh: boat, baseY: -0.15, phase: i * 2.1 + 1.1 });
    }
  }

  private buildSunsetSeagulls(): void {
    const birdMat = new THREE.MeshStandardMaterial({ color: '#fff7f0', roughness: 0.7 });
    const wingGeo = new THREE.BoxGeometry(0.85, 0.05, 0.28);

    const configs = [
      { cx: 74, cz: -28, r: 22, alt: 19, spd: 0.38, ph: 0.2 },
      { cx: 80, cz: -18, r: 26, alt: 22, spd: 0.34, ph: 2.0 },
      { cx: 70, cz: 32, r: 24, alt: 20, spd: 0.42, ph: 4.1 },
      { cx: 85, cz: 10, r: 30, alt: 26, spd: 0.31, ph: 5.2 },
      { cx: 68, cz: -55, r: 19, alt: 17, spd: 0.45, ph: 1.4 },
    ];

    for (const c of configs) {
      const bird = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 0.55), birdMat);
      bird.add(body);

      const leftWing = new THREE.Mesh(wingGeo, birdMat);
      leftWing.position.set(-0.42, 0, 0);
      bird.add(leftWing);

      const rightWing = new THREE.Mesh(wingGeo, birdMat);
      rightWing.position.set(0.42, 0, 0);
      bird.add(rightWing);

      this.group.add(bird);
      this.birds.push({
        mesh: bird,
        leftWing,
        rightWing,
        centerX: c.cx,
        centerZ: c.cz,
        radius: c.r,
        altitude: c.alt,
        speed: c.spd,
        phase: c.ph,
      });
    }
  }

  private buildWorldBoundaries(physics: PhysicsWorld): void {
    const h = 10;
    const t = 2;
    physics.addStaticBox(WORLD_BOUNDS.maxX - 3, h * 0.5 - 2, 0, t, h, 130, 0.2, 0.1);
    physics.addStaticBox(WORLD_BOUNDS.minX, h * 0.5 - 2, 0, t, h, 130, 0.2, 0.1);
    physics.addStaticBox(0, h * 0.5 - 2, WORLD_BOUNDS.minZ, 130, h, t, 0.2, 0.1);
    physics.addStaticBox(0, h * 0.5 - 2, WORLD_BOUNDS.maxZ, 130, h, t, 0.2, 0.1);
  }

  public update(elapsedTime: number): void {
    this.oceanUniforms.uTime.value = elapsedTime;

    // Gentle sunset ocean bobbing on offshore yacht & sailboats
    for (const b of this.boats) {
      b.mesh.position.y = b.baseY + Math.sin(elapsedTime * 1.15 + b.phase) * 0.22;
      b.mesh.rotation.z = Math.sin(elapsedTime * 0.9 + b.phase) * 0.035;
      b.mesh.rotation.x = Math.cos(elapsedTime * 0.75 + b.phase) * 0.02;
    }

    // Gliding coastal seagulls in the sunset sky
    for (const b of this.birds) {
      const ang = elapsedTime * b.speed + b.phase;
      const x = b.centerX + Math.cos(ang) * b.radius;
      const z = b.centerZ + Math.sin(ang) * b.radius;
      const y = b.altitude + Math.sin(elapsedTime * 1.2 + b.phase) * 1.1;
      b.mesh.position.set(x, y, z);
      b.mesh.rotation.y = -ang;
      const flap = Math.sin(elapsedTime * 5.2 + b.phase * 3) * 0.32;
      b.leftWing.rotation.z = flap;
      b.rightWing.rotation.z = -flap;
    }
  }
}
