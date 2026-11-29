import { perfOff } from '../../perfFlags';
import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { detectMobileDevice } from '../../mobile/isMobileDevice';
import type { KeepClearDisc, PedestrianMapInput, PedestrianRoad } from '../../npcs/PedestrianNetwork';
import { clipRoadLine, type TrafficRoad } from '../../police/TrafficNetwork';
import type { UpsellRunPath } from '../../upsell/UpsellRun';
import { DonutPlaza, GameMap, MinimapSource, SpawnPose, StickerWallSpot } from '../GameMap';
import { RoadRouter } from '../RoadRouter';
import { createBuildingMaterial } from './buildingMaterial';
import {
  canvasTexture,
  Flat,
  Geo,
  hash,
  inPoly,
  insetRing,
  parseColor,
  Ring,
  ringArea,
  ringCentroid,
  ringPerimeter,
  speckle,
  triangulate,
} from './geometry';
import { cropToView, expandBox, inBox, repairBuildings, RepairedBuilding } from './crop';
import { buildChunkedInstances, withStickerLabel } from './chunkedInstances';
import { buildEdgeBuildings, EdgeApron, EdgePlaza } from './edgeBuildings';
import { buildEdgePlazaProps } from './edgePlazas';
import { blendCarriagewaySplits, normalizeMunichRoads } from './roadCleanup';
import type { CityConfig } from './cityConfig';
import { MUNICH_CONFIG } from './munichConfig';
import { buildSixtPopup } from './SixtPopup';
import { buildSixtStandPopup } from './SixtStandPopup';
import { buildMerchStore, findMerchStoreSpot, MERCH_STORE_NAME, MerchStoreSpot } from '../MerchStore';
import { ParkedCarBatch } from '../../vehicles/ParkedCarBatch';
import { markStaticSubtree } from '../../engine/staticSubtree';
import { buildMarkings, buildStreetFurniture, findJunctions, Junction } from './streetDetails';
import { Box, MunichData, MunichPoly, MunichRoad } from './types';
import {
  buildGtaHorizon,
  buildViceCityProps,
  buildViceWelcomeArch,
  collectBoulevardPalms,
  createPalmCrownGeometry,
  createPalmFrondMaterial,
  createPalmTrunkGeometry,
  PALM_TIP_LOCAL,
} from './viceCityProps';

interface RoadHit {
  road: MunichRoad;
  dist: number;
  x: number;
  z: number;
  dx: number;
  dz: number;
}

/* ------------------------------------------------------------------ palette */

// Clean sunlit coastal / Los Santos architectural palette (lets the pink-purple sky light the facades naturally!)
const WALLS = [
  '#f4efe8', '#eee4d6', '#f6f3ee', '#e7dcc8', '#e3dfd8', '#f2e8dc', '#dde7e6', '#ebe6de', '#dcd7ce',
  '#f0e6d8', '#e8e2d8', '#f5ede4', '#e5ded4', '#d8e3e6', '#f3e5dc', '#eae3d6', '#e6d8c6', '#e2e6e4',
].map((c) => new THREE.Color(c));
const ROOFS = ['#9e5242', '#924b3e', '#84463b', '#a85a46', '#726570', '#69666e', '#985548'].map(
  (c) => new THREE.Color(c)
);
const ROOF_FLAT = new THREE.Color('#6c6b74');
const COPPER = new THREE.Color('#3ab8a8');

/** Wall height of the building collision mesh (cars and people never get higher) */
const COLLISION_WALL_HEIGHT = 10;

/**
 * Inner-city Munich (Altstadt, Maxvorstadt, Lehel, Isarvorstadt; ~2.6 x 2.8 km) built from
 * OpenStreetMap data: roads, pavements, plazas, parks, the Isar, tram tracks, 6 600+ buildings with
 * procedural facades and roof shapes, street trees and the Alps on the southern horizon.
 * Map data © OpenStreetMap contributors (ODbL).
 */
export class MunichMap implements GameMap {
  public readonly id: CityConfig['id'];
  public readonly group = new THREE.Group();
  public readonly followShadows = true;
  public readonly atmosphere = 'daylight' as const;
  public readonly attribution: string;
  public playerSpawn: SpawnPose = { x: 0, z: 0, yaw: 0 };
  public merchStore: MerchStoreSpot | null = null;
  public vehicleSpawns: SpawnPose[] = [];
  public minimap!: MinimapSource;
  public upsellRun: UpsellRunPath | null = null;
  private router: RoadRouter | null = null;

  private readonly map: MunichData;
  private readonly buildings: RepairedBuilding[];
  private readonly edgeAprons: EdgeApron[];
  private readonly edgePlazas: EdgePlaza[];
  private siegestorRondell: { x: number; z: number; radius: number } | null = null;
  private readonly edgeBuildingBoxes: Box[];
  private readonly physics: PhysicsWorld;
  private readonly view: Box;
  private junctions = new Map<string, Junction>();

  // wall segments of building outlines [x1, z1, x2, z2, ...] + spatial grid
  private readonly segs: number[] = [];
  private readonly segGrid = new Map<number, number[]>();
  private readonly CELL = 16;
  // building footprint spatial grid for O(1) point-in-building checks in isFree()
  private readonly bldgGrid = new Map<number, Ring[]>();
  private readonly BCELL = 64;
  // drivable road segments [x1, z1, x2, z2, roadIndex, ...] + spatial grid
  private readonly roadSegs: number[] = [];
  private readonly roadGrid = new Map<number, number[]>();
  private readonly RCELL = 40;

  private readonly landmarks: Array<{ n: string; x: number; z: number; featured?: boolean }> = [];
  private readonly waterPolys: MunichPoly[] = [];
  private horizon: THREE.Object3D | null = null;
  private readonly palmWind = { value: 0 };
  private updateViceProps: ((elapsedTime: number) => void) | null = null;
  private sixtArea: { x: number; z: number; r: number } | null = null;
  private sixtStandSpot: { x: number; z: number; r: number } | null = null;
  private sixtPopup: THREE.Group | null = null;
  private updateSixtPopup: ((elapsedTime: number) => void) | null = null;
  private driveOffRoute: Array<{ x: number; z: number }> = [];
  private updateLandmarks: ((elapsedTime: number) => void) | null = null;
  private landmarksOnCamera: ((cameraPosition: THREE.Vector3) => void) | null = null;
  private landmarkKeepClear: Array<{ x: number; z: number; r: number }> = [];
  /** upgrade run polyline across the Siegestor square (kept free of lamps / benches) */
  private upsellCorridor: number[] = [];

  /** Starts downloading munich.json immediately (can be called before Rapier WASM finishes) */
  public static prefetchData(cfg: CityConfig = MUNICH_CONFIG): Promise<MunichData> {
    return fetch(cfg.dataUrl).then((res) => {
      if (!res.ok) throw new Error(`${cfg.cityName} map data missing (${res.status})`);
      return res.json() as Promise<MunichData>;
    });
  }

  /**
   * Loads public/data/munich.json and builds the city in small time slices so the page stays
   * responsive (and the car models keep downloading) while it loads.
   */
  public static async load(
    physics: PhysicsWorld,
    vehicleCount: number,
    onProgress?: (progress: number, stage: string) => void,
    prefetchedData?: Promise<MunichData>,
    cfg: CityConfig = MUNICH_CONFIG
  ): Promise<MunichMap> {
    const report = onProgress ?? (() => undefined);
    report(0.02, `Loading ${cfg.cityName} map data`);
    const data = await (prefetchedData ?? MunichMap.prefetchData(cfg));
    report(0.15, cfg.preparingLabel);
    await yieldToBrowser();
    const map = new MunichMap(data, physics, vehicleCount, cfg);
    await map.build(report);
    return map;
  }

  private readonly vehicleCount: number;

  private readonly cfg: CityConfig;

  private constructor(map: MunichData, physics: PhysicsWorld, vehicleCount: number, cfg: CityConfig) {
    this.cfg = cfg;
    this.id = cfg.id;
    const PLAY = cfg.play;
    const m = map.meta;
    const data: Box = {
      minX: m.minX ?? -m.halfW,
      maxX: m.maxX ?? m.halfW,
      minZ: m.minZ ?? -m.halfH,
      maxZ: m.maxZ ?? m.halfH,
    };
    const v = expandBox(PLAY, cfg.backdrop);
    this.view = {
      minX: Math.max(v.minX, data.minX),
      maxX: Math.min(v.maxX, data.maxX),
      minZ: Math.max(v.minZ, data.minZ),
      maxZ: Math.min(v.maxZ, data.maxZ),
    };
    this.map = cropToView(map, this.view);
    this.map.roads = normalizeMunichRoads(this.map.roads, this.map.green);
    this.buildings = repairBuildings(this.map.buildings);
    const edge = buildEdgeBuildings(this.buildings, this.map.roads, PLAY, cfg.replacedBuildingIds);
    this.buildings.push(...edge.buildings);
    this.edgeAprons = edge.aprons;
    this.edgePlazas = edge.plazas;
    // the turnaround island behind the Siegestor carries a copy of the LMU fountain
    for (const p of this.edgePlazas) {
      if (p.rondell && Math.hypot(p.rondell.x - cfg.finishGate.x, p.rondell.z - cfg.finishGate.z) < 260) {
        p.rondell.bespokeFountain = true;
        this.siegestorRondell = p.rondell;
        break;
      }
    }
    this.edgeBuildingBoxes = edge.boxes;
    this.physics = physics;
    this.vehicleCount = vehicleCount;
    this.attribution = map.meta.attribution || '© OpenStreetMap contributors (ODbL)';
    this.group.name = cfg.groupName;
  }

  private async build(report: (progress: number, stage: string) => void): Promise<void> {
    report(0.2, 'Paving streets');
    await yieldToBrowser();
    this.buildGround();
    report(0.3, 'Raising buildings');
    await yieldToBrowser();
    await this.buildBuildings((f) => report(0.3 + f * 0.45, 'Raising buildings'));
    report(0.78, 'Setting up the SIXT station');
    await yieldToBrowser();
    this.placeSixtStation();
    this.upsellRun = this.buildUpsellRunPath();
    if (this.upsellRun) this.upsellRun.roadClearance = (x, z) => this.drivableClearance(x, z);
    const bespoke = this.cfg.buildLandmarks({
      physics: this.physics,
      waterPolys: this.waterPolys,
      siegestorRondell: this.siegestorRondell,
      isFree: (x, z, r) => this.isFree(x, z, r),
      onCarriageway: (x, z) => {
        const rd = this.roadAt(x, z, 14);
        return !!rd && rd.road.c <= 3 && rd.dist < rd.road.w / 2 + 0.3;
      },
    });
    bespoke.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.userData.isLandmark = true;
    });
    this.group.add(bespoke.group);
    this.updateLandmarks = bespoke.update;
    this.landmarksOnCamera = bespoke.onCamera ?? null;
    const animated = bespoke.animated;
    this.landmarkKeepClear.push(...bespoke.keepClearZones);
    // keep the upgrade run's way through the Siegestor square free of street furniture
    for (let i = 0; i + 3 < this.upsellCorridor.length; i += 2) {
      const ax = this.upsellCorridor[i];
      const az = this.upsellCorridor[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(this.upsellCorridor[i + 2] - ax, this.upsellCorridor[i + 3] - az) / 3));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        this.landmarkKeepClear.push({ x: ax + (this.upsellCorridor[i + 2] - ax) * t, z: az + (this.upsellCorridor[i + 3] - az) * t, r: 4.5 });
      }
    }
    for (const lm of bespoke.landmarks) this.landmarks.push({ ...lm, featured: true });
    // Keep turnaround rondells & curved road-end promenades free of random street lamps / trees
    for (const p of this.edgePlazas) {
      if (p.rondell) {
        this.landmarkKeepClear.push({ x: p.rondell.x, z: p.rondell.z, r: p.rondell.radius + 9.5 });
      }
      this.landmarkKeepClear.push({ x: p.x, z: p.z, r: Math.max(8, p.spanWidth * 0.55) });
    }
    this.placeMerchStore();
    this.group.add(buildEdgePlazaProps(this.edgePlazas, this.physics, this.palmWind));
    this.group.add(
      buildStreetFurniture({
        roads: this.map.roads,
        junctions: this.junctions,
        play: this.cfg.play,
        physics: this.physics,
        isFree: (x, z, r) => this.isFree(x, z, r),
        onCarriageway: (x, z) => {
          const rd = this.roadAt(x, z, 14);
          return !!rd && rd.road.c <= 3 && rd.dist < rd.road.w / 2 + 0.3;
        },
        keepClear: this.sixtArea,
        keepClearZones: this.landmarkKeepClear,
        candelabraStreets: this.cfg.candelabraStreets,
      })
    );
    report(0.88, 'Planting palm trees');
    await yieldToBrowser();
    this.buildTrees();
    const viceProps = buildViceCityProps({
      roads: this.map.roads,
      play: this.cfg.play,
      physics: this.physics,
      windUniform: this.palmWind,
      isFree: (x, z, r) => this.isFree(x, z, r),
      onCarriageway: (x, z) => {
        const rd = this.roadAt(x, z, 14);
        return !!rd && rd.road.c <= 3 && rd.dist < rd.road.w / 2 + 0.3;
      },
      keepClear: this.sixtArea,
      keepClearZones: this.landmarkKeepClear,
    });
    this.group.add(viceProps.group);
    this.updateViceProps = viceProps.update;
    this.buildHorizon();
    this.buildPhysicsBounds();
    if (!perfOff('freeze')) this.freezeStatic(animated);
    report(0.95, 'Drawing the map');
    await yieldToBrowser();
    this.minimap = this.buildMinimap();
    report(1, 'City ready');
  }

  /**
   * The city never moves: compute every world matrix once and stop three.js from recomposing and
   * re-multiplying them each frame (the scene root forces a world-matrix update of the whole tree
   * every frame). The horizon follows the camera and the fountain water is animated: those stay live.
   */
  private freezeStatic(animated: Set<THREE.Object3D>): void {
    this.group.updateMatrixWorld(true);
    const live = new Set<THREE.Object3D>(animated);
    if (this.horizon) live.add(this.horizon);
    // freeze every non-animated node and record which subtrees hold no animated node at all
    const fullyStatic = new Set<THREE.Object3D>();
    const freeze = (o: THREE.Object3D): boolean => {
      if (live.has(o)) return false; // animated subtree keeps its automatic updates
      o.matrixAutoUpdate = false;
      o.matrixWorldAutoUpdate = false;
      let all = true;
      for (const c of o.children) if (!freeze(c)) all = false;
      if (all) fullyStatic.add(o);
      return all;
    };
    // the map group itself stays live (one node) so moving / re-parenting the whole map still works
    for (const c of this.group.children) freeze(c);
    if (perfOff('skip')) return;
    // the highest fully static nodes are skipped by updateMatrixWorld as a whole
    const mark = (o: THREE.Object3D) => {
      if (fullyStatic.has(o)) markStaticSubtree(o);
      else if (!live.has(o)) for (const c of o.children) mark(c);
    };
    for (const c of this.group.children) mark(c);
  }


  /* ================================================================ ground, roads */

  private buildGround(): void {
    const map = this.map;
    const stdMat = (tex: THREE.Texture, extra: THREE.MeshStandardMaterialParameters = {}) =>
      new THREE.MeshStandardMaterial({
        map: tex,
        vertexColors: true,
        roughness: 0.95,
        metalness: 0,
        depthWrite: false,
        ...extra,
      });

    const paveTex = canvasTexture(512, (ctx, s) => {
      speckle(ctx, s, '#dcd6ce', 30, 7000, 1.8);
      ctx.strokeStyle = 'rgba(95,88,80,0.24)';
      ctx.lineWidth = 1.5;
      const n = 8;
      const st = s / n;
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const off = r % 2 ? st / 2 : 0;
          ctx.strokeRect(c * st + off - st, r * st, st, st);
          ctx.strokeRect(c * st + off, r * st, st, st);
        }
      }
    });
    const asphaltTex = canvasTexture(512, (ctx, s) => {
      speckle(ctx, s, '#303237', 34, 18000, 1.2);
    });
    const grassTex = canvasTexture(256, (ctx, s) => {
      const rnd = speckle(ctx, s, '#3f9d54', 100, 8000, 2.8);
      for (let i = 0; i < 2200; i++) {
        ctx.fillStyle = `rgba(${34 + rnd() * 52},${128 + rnd() * 68},${44 + rnd() * 44},0.34)`;
        ctx.fillRect(rnd() * s, rnd() * s, 1.5, 3);
      }
    });

    // 1 – base ground (warm sunlit coastal stone promenade)
    const size = 6000;
    const base = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshStandardMaterial({ map: paveTex, color: 0xeee8df, roughness: 0.88, depthWrite: false })
    );
    base.geometry.rotateX(-Math.PI / 2);
    const buv = base.geometry.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < buv.count; i++) buv.setXY(i, (buv.getX(i) * size) / 6, (buv.getY(i) * size) / 6);
    base.renderOrder = 1;
    base.receiveShadow = true;
    base.frustumCulled = false;
    this.group.add(base);

    // 2 – real OSM parks and lawns (lush tropical emerald + warm golden beach-sand accents)
    const green = new Flat(7);
    const gcol = [null, new THREE.Color('#ffffff'), new THREE.Color('#b6f0c8'), new THREE.Color('#f7dfa8')];
    for (const g of map.green) {
      if (Math.abs(ringArea(g.o)) < 45) continue;
      green.poly(g.o, g.hs, gcol[g.k ?? 1] ?? gcol[1]!);
    }
    this.group.add(green.mesh(stdMat(grassTex), 2, 0.002));

    // 3 – water (vibrant turquoise Miami-lagoon sheen)
    const water = new Flat(30);
    const wcol = new THREE.Color('#ffffff');
    for (const w of map.water) {
      water.poly(w.o, w.hs, wcol);
      this.waterPolys.push(w);
    }
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x1fd0dc,
      emissive: 0x0b586a,
      emissiveIntensity: 0.42,
      roughness: 0.08,
      metalness: 0.42,
      depthWrite: false,
      vertexColors: true,
    });
    this.group.add(water.mesh(waterMat, 3, 0.003));

    // 4 – warm sunlit sidewalk slabs & natural stone curb lip
    const pave = new Flat(6);
    const cPath = new THREE.Color('#eadcc8');
    const cSlab = new THREE.Color('#eee8df');
    const cKerb = new THREE.Color('#d2cbc2');
    for (const r of map.roads) if (r.c === 4) pave.ribbon(r.p, r.w, cPath, 0, false);
    for (const a of map.areas) pave.poly(a.o, a.hs, cSlab);
    for (const r of map.roads) if (r.c === 3) pave.ribbon(r.p, r.w, cSlab);
    // drawn roads: dual-carriageway splits blended into the wide street (topology stays in map.roads)
    const drawn = blendCarriagewaySplits(map.roads);
    for (const r of drawn) {
      if (r.c === 1 || r.c === 2) pave.ribbon(r.p, r.w + 0.55, cKerb);
    }
    this.group.add(pave.mesh(stdMat(paveTex, { roughness: 0.88 }), 4, 0.006));

    // 5 – sleek dark charcoal asphalt with subtle sunset sheen
    const asph = new Flat(9);
    const cAsphalt = new THREE.Color('#ffffff');
    for (const cls of [1, 2]) {
      for (const r of drawn) {
        if (r.c === cls) asph.ribbon(r.p, r.w, cAsphalt);
      }
    }
    // Smooth circular asphalt turnaround bays for grand boulevard rondell plazas
    for (const p of this.edgePlazas) {
      if (p.asphaltFlare) asph.poly(p.asphaltFlare, undefined, cAsphalt);
    }
    this.group.add(asph.mesh(stdMat(asphaltTex, { roughness: 0.68, metalness: 0.05 }), 5, 0.012));

    // 5b – curved sunlit stone promenades & granite curbs smoothly closing road ends into plazas
    if (this.edgeAprons.length || this.edgePlazas.length) {
      const aprons = new Flat(6);
      for (const a of this.edgeAprons) {
        aprons.poly(a.slab, undefined, cSlab);
        aprons.poly(a.kerb, undefined, cKerb);
      }
      for (const p of this.edgePlazas) {
        aprons.poly(p.promenadeSlab, undefined, cSlab);
        aprons.poly(p.promenadeKerb, undefined, cKerb);
      }
      this.group.add(aprons.mesh(stdMat(paveTex, { roughness: 0.88 }), 6, 0.016));
    }

    // Junction graph (used for spacing street lamps cleanly away from intersections)
    this.junctions = findJunctions(map.roads);
    // Clip straight road markings cleanly before turnaround rondells, curved promenades & border buildings
    const excludeMarkings = (x: number, z: number): boolean => {
      if (inBox(x, z, this.cfg.play, -30)) return false;
      for (let i = 0; i < this.edgePlazas.length; i++) {
        if (inBox(x, z, this.edgePlazas[i].excludeBox, 0.8)) return true;
      }
      for (let i = 0; i < this.edgeAprons.length; i++) {
        if (inBox(x, z, this.edgeAprons[i].box, 0.6)) return true;
      }
      for (let i = 0; i < this.edgeBuildingBoxes.length; i++) {
        if (inBox(x, z, this.edgeBuildingBoxes[i], 0.5)) return true;
      }
      return false;
    };
    // Compute the SIXT fleet parking bays up front so crosswalks & stop lines never cut across them
    this.vehicleSpawns = this.computeSixtVehicleSpawns();
    // the fleet parks in the kerb lanes around the SIXT station: no lane arrows or overlapping crosswalks there
    this.group.add(
      buildMarkings(
        drawn,
        map.rails,
        this.junctions,
        this.cfg.play,
        { x: this.cfg.sixtNear.x, z: this.cfg.sixtNear.z, r: 60 },
        excludeMarkings,
        this.vehicleSpawns
      )
    );

    // drivable road lookup grid (street names, rescue spots)
    map.roads.forEach((r, idx) => {
      if (r.c > 3) return;
      for (let i = 0; i < r.p.length - 2; i += 2) {
        const s = this.roadSegs.length / 5;
        this.roadSegs.push(r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], idx);
        gridInsert(this.roadGrid, this.RCELL, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], s, r.w / 2 + 4);
      }
    });
  }

  /* ================================================================ buildings */

  private async buildBuildings(onProgress: (fraction: number) => void): Promise<void> {
    const CH = 220;
    const chunks = new Map<number, Geo>();
    const playableChunks = new Set<Geo>();
    const chunkFor = (x: number, z: number) => {
      const k = Math.floor(x / CH) * 1000 + Math.floor(z / CH);
      let g = chunks.get(k);
      if (!g) chunks.set(k, (g = new Geo(true)));
      return g;
    };
    let sliceStart = performance.now();
    let index = 0;

    // collision: vertical wall quads of every building outline, one trimesh
    const colVerts: number[] = [];
    const colIdx: number[] = [];
    const addWall = (x1: number, z1: number, x2: number, z2: number, y0: number, y1: number) => {
      const b = colVerts.length / 3;
      colVerts.push(x1, y0, z1, x2, y0, z2, x2, y1, z2, x1, y1, z1);
      colIdx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };

    const collideBox = expandBox(this.cfg.play, 32);
    for (const b of this.buildings) {
      // time slicing: hand control back to the browser every ~12 ms
      if (++index % 64 === 0 && performance.now() - sliceStart > 12) {
        onProgress(index / this.buildings.length);
        await yieldToBrowser();
        sliceStart = performance.now();
      }
      const outline = b.o;
      const ring = b.ro ?? b.o;
      const sA = Math.sign(ringArea(ring)) || 1;
      const isCanopy = b.k === 'roof';
      const [ocx, ocz] = ringCentroid(outline);
      const playable = inBox(ocx, ocz, collideBox);

      if (this.cfg.replacedBuildingIds.has(b.i)) continue;
      const ov = this.cfg.overrides[b.i];
      const effH = ov?.h ?? b.h;
      const effC = ov?.c ?? b.c;
      const effRc = ov?.rc ?? b.rc;
      const effRs = ov?.rs ?? b.rs;
      const effRh = ov?.rh ?? b.rh;

      if (!b.p && !isCanopy && !b.mh && playable) {
        const ring = outline;
        let bMinX = Infinity, bMaxX = -Infinity, bMinZ = Infinity, bMaxZ = -Infinity;
        for (let i = 0, n = ring.length; i < n; i += 2) {
          const j = (i + 2) % n;
          const x1 = ring[i], z1 = ring[i + 1];
          if (x1 < bMinX) bMinX = x1;
          if (x1 > bMaxX) bMaxX = x1;
          if (z1 < bMinZ) bMinZ = z1;
          if (z1 > bMaxZ) bMaxZ = z1;
          const id = this.segs.length / 4;
          this.segs.push(x1, z1, ring[j], ring[j + 1]);
          gridInsert(this.segGrid, this.CELL, x1, z1, ring[j], ring[j + 1], id, 0.5);
          addWall(x1, z1, ring[j], ring[j + 1], -1, Math.min(effH, COLLISION_WALL_HEIGHT));
        }
        const gx0 = Math.floor(bMinX / this.BCELL);
        const gx1 = Math.floor(bMaxX / this.BCELL);
        const gz0 = Math.floor(bMinZ / this.BCELL);
        const gz1 = Math.floor(bMaxZ / this.BCELL);
        for (let gx = gx0; gx <= gx1; gx++) {
          for (let gz = gz0; gz <= gz1; gz++) {
            const bk = gx * 100003 + gz;
            let list = this.bldgGrid.get(bk);
            if (!list) this.bldgGrid.set(bk, (list = []));
            list.push(ring);
          }
        }
        const cx0 = Math.floor(bMinX / this.BCELL), cx1 = Math.floor(bMaxX / this.BCELL);
        const cz0 = Math.floor(bMinZ / this.BCELL), cz1 = Math.floor(bMaxZ / this.BCELL);
        for (let bx = cx0; bx <= cx1; bx++) {
          for (let bz = cz0; bz <= cz1; bz++) {
            const k = bx * 100003 + bz;
            let list = this.bldgGrid.get(k);
            if (!list) this.bldgGrid.set(k, (list = []));
            list.push(ring);
          }
        }
      }
      const [cx, cz] = ringCentroid(ring);
      if (b.n && playable) this.landmarks.push({ n: b.n, x: cx, z: cz });
      if (b.x) continue; // modelled by its parts

      const g = chunkFor(cx, cz);
      if (inBox(cx, cz, this.cfg.play, 120)) playableChunks.add(g);
      const rnd = hash(b.i);
      const rnd2 = hash(b.i + 7919);
      const area = Math.abs(ringArea(ring));
      const base = b.mh || 0;
      const h = Math.max(base + 0.4, effH);

      // historic palais corridor (Munich: Ludwigstraße Klenze / Gärtner; Berlin: Pariser Platz / Unter den Linden)
      const specialKind = this.cfg.facadeKinds[b.i];
      const isLmuComplex = specialKind === 8;
      const zone = this.cfg.facadeZone?.(b, cx, cz) ?? null;
      const onLudwig = !!zone && !isCanopy && b.t !== 'c' && b.t !== 'm' && b.t !== 'g';
      const isKlenzeZone = onLudwig && !isLmuComplex && zone === 'klenze';
      const isGaertnerZone = onLudwig && (isLmuComplex || zone === 'gaertner');

      const KLENZE_WALLS = ['#f4efe6', '#eee4d2', '#f6f2eb', '#e8decb', '#ece7de'];
      const GAERTNER_WALLS = ['#f2ece2', '#ede1ce', '#f4eee6', '#e6dac4', '#eae4da'];
      let wall = parseColor(effC, null);
      if (!wall) {
        if (isKlenzeZone) wall = new THREE.Color(KLENZE_WALLS[Math.floor(rnd * KLENZE_WALLS.length)]);
        else if (isGaertnerZone) wall = new THREE.Color(GAERTNER_WALLS[Math.floor(rnd * GAERTNER_WALLS.length)]);
        else wall = WALLS[Math.floor(rnd * WALLS.length)];
      } else if (!ov?.c) {
        // Subtle sunlit coastal lift without washing out into pink
        wall = wall.clone().lerp(WALLS[Math.floor(rnd * WALLS.length)], 0.22);
      }
      if (b.m === 'brick' && !effC && !onLudwig) wall = new THREE.Color('#a8674d');
      if (b.m === 'glass' && !effC && !onLudwig) wall = new THREE.Color('#9fb0b8');
      if (isCanopy) wall = new THREE.Color('#8a8c8e');
      let shape = effRs || 'pitched';
      const hasHoles = !!(b.hs && b.hs.length);
      const special = ['dome', 'onion', 'cone', 'pyramidal', 'round'].includes(shape) && !hasHoles;
      if (shape !== 'flat' && !special) shape = 'pitched';
      if (isCanopy || h - base < 4.5 || ((b.t === 'm' || b.t === 'g') && !special)) shape = 'flat';

      let rh = 0;
      const inR = (2 * area) / (ringPerimeter(ring) || 1);
      if (shape === 'pitched') rh = Math.min(effRh ?? 3.4, (h - base) * 0.4, inR * 0.55);
      else if (special) {
        rh = Math.min(
          effRh ?? (shape === 'dome' || shape === 'onion' ? Math.sqrt(area) * 0.6 : Math.sqrt(area) * 0.5),
          (h - base) * 0.7
        );
      }
      if (rh < 0.6 && shape === 'pitched') shape = 'flat';
      const top = h - (shape === 'flat' ? 0 : rh);
      let roof = parseColor(effRc, null);
      if (!roof) {
        roof =
          (b.t === 'm' || b.t === 'g') && shape === 'flat'
            ? wall.clone().multiplyScalar(0.9)
            : shape === 'flat'
              ? ROOF_FLAT
              : shape === 'dome' || shape === 'onion'
                ? COPPER
                : isKlenzeZone && rnd2 < 0.65
                  ? new THREE.Color('#646566')
                  : isGaertnerZone
                    ? new THREE.Color('#a14a34')
                    : ROOFS[Math.floor(rnd2 * ROOFS.length)];
      }

      // --- walls with facade data
      const wallH = top - base;
      const floorsN = isLmuComplex ? 3 : Math.max(1, Math.round(wallH / (onLudwig ? 4.0 : 3.4)));
      let kind = 1;
      if (isCanopy || wallH < 2.6 || area < 14) kind = 0;
      else if (b.t === 'g') kind = 4;
      else if (b.t === 'm') kind = 0;
      else if (b.t === 'c') kind = 3;
      else if (specialKind) kind = specialKind; // bespoke facades (Munich: LMU Bifora 8, Staatsbibliothek 7)
      else if (isKlenzeZone && !base && wallH >= 8.5) kind = 5; // Klenze Renaissance palais (no shop fronts!)
      else if (isGaertnerZone && !base && wallH >= 8.5) kind = 6; // Gärtner Rundbogenstil (round arches + Bogenfries!)
      else if (!base && wallH >= 8.5 && rnd2 > 0.25) kind = 2;
      const seed = rnd * 100;
      let gax = 1;
      let gaz = 0;
      let gmin = 0;
      let gmax = 1;
      if (kind === 4) {
        let best = 0;
        for (let i = 0, n = ring.length; i < n; i += 2) {
          const j = (i + 2) % n;
          const ex = ring[j] - ring[i];
          const ez = ring[j + 1] - ring[i + 1];
          const l = Math.hypot(ex, ez);
          if (l < 0.5) continue;
          let lo = 1e9;
          let hi = -1e9;
          for (let k = 0; k < ring.length; k += 2) {
            const pr = (ring[k] * ex + ring[k + 1] * ez) / l;
            lo = Math.min(lo, pr);
            hi = Math.max(hi, pr);
          }
          if (hi - lo > best) {
            best = hi - lo;
            gax = ex / l;
            gaz = ez / l;
            gmin = lo;
            gmax = hi;
          }
        }
        if (gmax - gmin < 1) gmax = gmin + 1;
      }
      const doRing = (r: Ring, outSign: number) => {
        for (let i = 0, n = r.length; i < n; i += 2) {
          const j = (i + 2) % n;
          const x1 = r[i];
          const z1 = r[i + 1];
          const x2 = r[j];
          const z2 = r[j + 1];
          const dx = x2 - x1;
          const dz = z2 - z1;
          const len = Math.hypot(dx, dz);
          if (len < 0.05) continue;
          const nx = (dz / len) * outSign;
          const nz = (-dx / len) * outSign;
          const bays =
            kind === 4
              ? len > 13
                ? 1
                : 0
              : kind === 3
                ? len < 4
                  ? 0
                  : Math.max(1, Math.round(len / 6.5))
                : kind === 8
                  ? len < 2.8
                    ? 0
                    : Math.max(1, Math.round(len / 4.2))
                  : len < 2.2
                    ? 0
                    : Math.max(1, Math.round(len / 3.1));
          const floors = kind === 4 ? 1 : kind === 3 ? Math.max(1, Math.round(wallH / 26)) : floorsN;
          const flip = outSign < 0;
          let u1 = 0;
          let u2 = bays;
          if (kind === 4) {
            const along = Math.abs((dx * gax + dz * gaz) / len) > 0.8;
            u1 = along ? (x1 * gax + z1 * gaz - gmin) / (gmax - gmin) : 0;
            u2 = along ? (x2 * gax + z2 * gaz - gmin) / (gmax - gmin) : 0;
            u1 = Math.min(0.9999, Math.max(0, u1));
            u2 = Math.min(0.9999, Math.max(0, u2));
          }
          const A = [x1, base, z1, u1, 0];
          const B = [x2, base, z2, u2, 0];
          const C = [x2, top, z2, u2, floors];
          const D = [x1, top, z1, u1, floors];
          const order = flip ? [A, B, C, A, C, D] : [A, C, B, A, D, C];
          for (const p of order) g.v(p[0], p[1], p[2], nx, 0, nz, wall, p[3], p[4], seed, kind);
        }
      };
      doRing(ring, sA);
      if (hasHoles) for (const hr of b.hs!) doRing(hr, -(Math.sign(ringArea(hr)) || 1));
      if (base > 0) {
        const { all, tris } = triangulate(ring, b.hs);
        for (const t of tris) {
          g.tri(all[t[0]].x, base, all[t[0]].y, all[t[1]].x, base, all[t[1]].y, all[t[2]].x, base, all[t[2]].y, wall, 0, -1, 0);
        }
      }

      // --- roof
      if (special) {
        let prof: number[][];
        if (shape === 'pyramidal' || shape === 'cone') prof = [[1, 0], [0, 1]];
        else if (shape === 'onion') prof = [[1, 0], [1.22, 0.14], [1.3, 0.28], [1.18, 0.44], [0.85, 0.6], [0.45, 0.74], [0.16, 0.88], [0, 1]];
        else prof = [[1, 0], [0.96, 0.26], [0.84, 0.5], [0.64, 0.72], [0.36, 0.9], [0, 1]];
        for (let s = 0; s < prof.length - 1; s++) {
          const [s0, y0] = prof[s];
          const [s1, y1] = prof[s + 1];
          const ya = top + y0 * rh;
          const yb = top + y1 * rh;
          for (let i = 0, n = ring.length; i < n; i += 2) {
            const j = (i + 2) % n;
            const ax = cx + (ring[i] - cx) * s0;
            const az = cz + (ring[i + 1] - cz) * s0;
            const bx = cx + (ring[j] - cx) * s0;
            const bz = cz + (ring[j + 1] - cz) * s0;
            const dx2 = cx + (ring[i] - cx) * s1;
            const dz2 = cz + (ring[i + 1] - cz) * s1;
            const ex = cx + (ring[j] - cx) * s1;
            const ez = cz + (ring[j + 1] - cz) * s1;
            const hx = (ring[i] + ring[j]) / 2 - cx;
            const hz = (ring[i + 1] + ring[j + 1]) / 2 - cz;
            g.tri(ax, ya, az, bx, ya, bz, ex, yb, ez, roof, hx, 0.6 * Math.hypot(hx, hz), hz);
            if (s1 > 0) g.tri(ax, ya, az, ex, yb, ez, dx2, yb, dz2, roof, hx, 0.6 * Math.hypot(hx, hz), hz);
          }
        }
      } else {
        let capOuter: Ring = ring;
        let capHoles: Ring[] | undefined = b.hs;
        let capY = top;
        if (shape === 'pitched') {
          const d = Math.min(rh * 1.15, inR * 0.42);
          let io = insetRing(ring, d, sA > 0 ? 1 : -1);
          let ih: Ring[] | null = null;
          if (io && hasHoles) {
            const insets = b.hs!.map((hr) => insetRing(hr, d, (Math.sign(ringArea(hr)) || 1) > 0 ? -1 : 1));
            if (insets.some((x) => !x)) io = null;
            else ih = insets as Ring[];
          }
          if (io && Math.abs(ringArea(io)) > area * 0.12 && Math.sign(ringArea(io)) === sA) {
            const slope = (r: Ring, ir: Ring) => {
              for (let i = 0, n = r.length; i < n; i += 2) {
                const j = (i + 2) % n;
                const hx = (r[i] + r[j]) / 2 - (ir[i] + ir[j]) / 2;
                const hz = (r[i + 1] + r[j + 1]) / 2 - (ir[i + 1] + ir[j + 1]) / 2;
                g.tri(r[i], top, r[i + 1], r[j], top, r[j + 1], ir[j], h, ir[j + 1], roof!, hx, 1, hz);
                g.tri(r[i], top, r[i + 1], ir[j], h, ir[j + 1], ir[i], h, ir[i + 1], roof!, hx, 1, hz);
              }
            };
            slope(ring, io);
            if (ih) b.hs!.forEach((hr, k) => slope(hr, ih![k]));
            capOuter = io;
            capHoles = ih ?? undefined;
            capY = h;
          }
        }
        const { all, tris } = triangulate(capOuter, capHoles);
        const capCol = shape === 'flat' ? roof : roof.clone().multiplyScalar(0.92);
        for (const t of tris) {
          g.tri(all[t[0]].x, capY, all[t[0]].y, all[t[1]].x, capY, all[t[1]].y, all[t[2]].x, capY, all[t[2]].y, capCol, 0, 1, 0);
        }
      }
    }

    const mat = createBuildingMaterial();
    for (const g of chunks.values()) {
      if (!g.n) continue;
      const m = new THREE.Mesh(g.build(), mat);
      // the shadow frustum only ever covers the playable area: backdrop chunks need no shadow pass
      m.castShadow = playableChunks.has(g);
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.userData.isBuilding = true;
      this.group.add(m);
    }

    if (colIdx.length) this.physics.addStaticTrimesh(new Float32Array(colVerts), new Uint32Array(colIdx));
  }

  /* ================================================================ SIXT station */

  private computeSixtVehicleSpawns(): SpawnPose[] {
    const cfg = this.cfg;
    const road = this.findRoadNear(cfg.sixtStreet, cfg.sixtNear.x, cfg.sixtNear.z);
    if (!road) {
      return Array.from({ length: this.vehicleCount }, (_, i) => ({ x: i * 6, z: 4, yaw: 0 }));
    }
    const { pts, s0 } = road;
    const sample = (s: number) => samplePolyline(pts, s);
    const mid = sample(s0);
    const north = mid.dx * cfg.driveDir.x + mid.dz * cfg.driveDir.z > 0 ? 1 : -1;
    const heading = (s: number) => {
      const p = sample(s);
      return { x: p.x, z: p.z, dx: p.dx * north, dz: p.dz * north };
    };
    const kerbOffset = road.road.w / 2 - 1.35;
    const spacing = 6.4;
    const nRight = Math.min(this.vehicleCount, Math.max(6, Math.ceil(this.vehicleCount / 2)));
    const nLeft = this.vehicleCount - nRight;
    const spawns: SpawnPose[] = [];
    const row = (count: number, side: 1 | -1) => {
      for (let i = 0; i < count; i++) {
        const s = s0 + (i - (count - 1) / 2) * spacing * north;
        const p = heading(s);
        // right of heading (dx, dz) is (-dz, dx); left-kerb cars face the other way (oncoming lane)
        const rx = -p.dz * side;
        const rz = p.dx * side;
        const yaw = Math.atan2(p.dx * side, p.dz * side);
        spawns.push({ x: p.x + rx * kerbOffset, z: p.z + rz * kerbOffset, yaw });
      }
    };
    row(nRight, 1);
    row(nLeft, -1);
    return spawns;
  }

  /** Glass merch pavilion on the SIXT street, close to the station and marked on the minimap */
  private placeMerchStore(): void {
    this.merchStore = findMerchStoreSpot({
      roads: this.map.roads,
      station: this.playerSpawn,
      mainStreet: this.cfg.sixtStreet,
      inPlay: (x, z) => inBox(x, z, this.cfg.play, -25),
      isFree: (x, z, r) => this.isFree(x, z, r),
      blocked: (x, z) => {
        const rd = this.roadAt(x, z, 14);
        if (rd && rd.dist < rd.road.w / 2 + 0.5) return true;
        if (this.isInWater(x, 0, z)) return true;
        if (this.sixtStandSpot && Math.hypot(x - this.sixtStandSpot.x, z - this.sixtStandSpot.z) < 8) return true;
        return this.landmarkKeepClear.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + 1);
      },
    });
    if (!this.merchStore) return;
    this.group.add(buildMerchStore(this.physics, this.merchStore));
    this.landmarkKeepClear.push({ x: this.merchStore.x, z: this.merchStore.z, r: 4.6 });
    this.landmarks.push({ n: MERCH_STORE_NAME, x: this.merchStore.x, z: this.merchStore.z, featured: true });
  }

  /**
   * Parks the fleet along both kerbs of Ludwigstraße in front of the SIXT-branded Bazargebäude.
   * The first 6 (showroom) cars stand on the stand's side, the rest on the opposite kerb.
   */
  private placeSixtStation(): void {
    const cfg = this.cfg;
    const road = this.findRoadNear(cfg.sixtStreet, cfg.sixtNear.x, cfg.sixtNear.z);
    if (!road) {
      this.playerSpawn = { x: 0, z: 0, yaw: 0 };
      if (this.vehicleSpawns.length === 0) this.vehicleSpawns = this.computeSixtVehicleSpawns();
      return;
    }
    const { pts, s0 } = road;
    const sample = (s: number) => samplePolyline(pts, s);

    // drive direction (Munich: north towards the Siegestor)
    const mid = sample(s0);
    const north = mid.dx * cfg.driveDir.x + mid.dz * cfg.driveDir.z > 0 ? 1 : -1;
    const heading = (s: number) => {
      const p = sample(s);
      return { x: p.x, z: p.z, dx: p.dx * north, dz: p.dz * north };
    };
    if (this.vehicleSpawns.length === 0) this.vehicleSpawns = this.computeSixtVehicleSpawns();

    // the SIXT branding sits on the Bazargebäude behind the row; the bays are marked on the road
    const c = heading(s0);
    const rx = -c.dz;
    const rz = c.dx;
    // Munich brands the Bazargebäude; other cities get a free-standing SIXT stand on the pavement
    let standOffset = road.road.w / 2 + 3.2;
    for (const off of [road.road.w / 2 + 3.2, road.road.w / 2 + 2.6, road.road.w / 2 + 2]) {
      if (this.isFree(c.x + rx * off, c.z + rz * off, 2.4)) {
        standOffset = off;
        break;
      }
    }
    const standX = c.x + rx * standOffset;
    const standZ = c.z + rz * standOffset;
    if (cfg.id !== 'munich') this.sixtStandSpot = { x: standX, z: standZ, r: 3.4 };
    const flagWindYaw = Math.atan2(c.dx, c.dz) - 0.2;
    this.sixtPopup =
      cfg.id === 'munich'
        ? buildSixtPopup(this.physics, { bays: this.vehicleSpawns, windYaw: flagWindYaw })
        : buildSixtStandPopup(this.physics, {
            x: standX,
            z: standZ,
            yaw: Math.atan2(-rx, -rz),
            along: { x: c.dx, z: c.dz },
            bays: this.vehicleSpawns,
          });
    this.updateSixtPopup = (this.sixtPopup.userData.update as ((t: number) => void) | undefined) ?? (() => {});
    const popupKeepClear = this.sixtPopup.userData.keepClear as Array<{ x: number; z: number; r: number }> | undefined;
    if (popupKeepClear) this.landmarkKeepClear.push(...popupKeepClear);
    // static signage and bay lines: one mesh per material (far fewer draw calls);
    // the waving flags stay live
    if (!perfOff('popup')) ParkedCarBatch.bakeStatic(this.sixtPopup, (this.sixtPopup.userData.animated as Set<THREE.Object3D> | undefined) ?? new Set());
    // tagged after baking so the merged meshes carry the flag (sticker raycasts)
    this.sixtPopup.traverse((o) => {
      if (o instanceof THREE.Mesh) o.userData.isSixtPopup = true;
    });
    this.group.add(this.sixtPopup);

    // player starts on the pavement a few metres south of the middle of the row,
    // looking diagonally along the row of cars
    const spawnOff = road.road.w / 2 + 1.6;
    const back = 9;
    this.playerSpawn = {
      x: c.x + rx * spawnOff - c.dx * back,
      z: c.z + rz * spawnOff - c.dz * back,
      yaw: Math.atan2(c.dx * 0.8 - rx * 0.6, c.dz * 0.8 - rz * 0.6),
    };
    this.sixtArea = { x: c.x + rx * (road.road.w / 4), z: c.z + rz * (road.road.w / 4), r: 26 };

    // Iconic glowing BLAU Weiß City Welcome Arches framing BOTH ends (north & south) of the SIXT parking lot!
    const totalLen = polylineLength(pts);
    const archAt = (targetS: number) => {
      if (targetS >= 3 && targetS <= totalLen - 3) return heading(targetS);
      const clampedS = Math.min(totalLen, Math.max(0, targetS));
      const pt = heading(clampedS);
      const extra = (targetS - clampedS) * north;
      return { x: pt.x + pt.dx * extra, z: pt.z + pt.dz * extra, dx: pt.dx, dz: pt.dz };
    };
    // the pylons (1.7 m x 1.9 m base) must stand on the pavement: clear of the street itself and of
    // every cross street (junction mouths, crossings), otherwise cars drive straight into them
    const PYLON_CLEAR = 1.4;
    const pylonsClear = (p: { x: number; z: number; dx: number; dz: number }, span: number) => {
      for (const sx of [-1, 1]) {
        const px = p.x - p.dz * (span * 0.5) * sx;
        const pz = p.z + p.dx * (span * 0.5) * sx;
        if (this.drivableClearance(px, pz) < PYLON_CLEAR) return false;
      }
      return true;
    };
    const baseSpan = Math.max(15.5, road.road.w + 2.4);
    for (const dir of [1, -1]) {
      // search outward from 34 m for a spot where both pylons are off the asphalt
      let pt = archAt(s0 + 34 * dir * north);
      let archSpan = baseSpan;
      search: for (const w of [0, 1.5, 3]) {
        for (let k = 0; k <= 20; k++) {
          const off = 34 + (k % 2 === 0 ? k : -(k + 1));
          const cand = archAt(s0 + off * dir * north);
          if (pylonsClear(cand, baseSpan + w)) {
            pt = cand;
            archSpan = baseSpan + w;
            break search;
          }
        }
      }
      const ax = pt.x;
      const az = pt.z;
      const adx = pt.dx;
      const adz = pt.dz;
      this.group.add(
        buildViceWelcomeArch({
          x: ax,
          z: az,
          dx: adx,
          dz: adz,
          roadWidth: road.road.w,
          span: archSpan,
          physics: this.physics,
          windUniform: this.palmWind,
          banner: cfg.archBanner,
          drawFlag: cfg.drawFlag,
          windYaw: flagWindYaw,
        })
      );
      const archRx = -adz;
      const archRz = adx;
      for (const sx of [-1, 1]) {
        this.landmarkKeepClear.push({
          x: ax + archRx * (archSpan * 0.5) * sx,
          z: az + archRz * (archSpan * 0.5) * sx,
          r: 4.0,
        });
      }
    }

    // Build a guaranteed unobstructed 380m drive-off route straight north up Ludwigstraße
    // from right beside the SIXT pop-up stand toward LMU & Siegestor, centered cleanly in
    // the inner northbound right-hand lane (~3.1m right of the double centerline).
    const laneOff = 3.1;
    const routePts: Array<{ x: number; z: number; s: number }> = [];
    const dirX = cfg.driveDir.x;
    const dirZ = cfg.driveDir.z;
    const s0Proj = c.x * dirX + c.z * dirZ;
    for (const r of this.map.roads) {
      if ((r.n !== cfg.itemDriveStreet && r.n !== cfg.sixtStreet) || r.c > 2 || r.w < cfg.driveOffMinWidth) continue;
      for (let i = 0; i < r.p.length; i += 2) {
        const px = r.p[i];
        const pz = r.p[i + 1];
        const sp = px * dirX + pz * dirZ - s0Proj;
        if (sp >= -6 && sp <= 700) {
          routePts.push({ x: px, z: pz, s: sp });
        }
      }
    }
    // Order along the drive direction and deduplicate nearby vertices
    routePts.sort((a, b) => a.s - b.s);
    const deduped: Array<{ x: number; z: number }> = [{ x: c.x + rx * laneOff, z: c.z + rz * laneOff }];
    for (const p of routePts) {
      const shiftedX = p.x + rx * laneOff;
      const shiftedZ = p.z + rz * laneOff;
      const prev = deduped[deduped.length - 1];
      if (Math.hypot(shiftedX - prev.x, shiftedZ - prev.z) >= 8) {
        deduped.push({ x: shiftedX, z: shiftedZ });
      }
    }
    this.driveOffRoute =
      deduped.length >= 2
        ? deduped
        : [
            { x: c.x + rx * laneOff, z: c.z + rz * laneOff },
            { x: c.x + rx * laneOff + c.dx * 360, z: c.z + rz * laneOff + c.dz * 360 },
          ];
  }

  private findRoadNear(name: string, nx: number, nz: number): { road: MunichRoad; pts: Ring; s0: number } | null {
    let best: { road: MunichRoad; pts: Ring; s0: number } | null = null;
    let bd = 1e9;
    for (const r of this.map.roads) {
      if (r.n !== name || r.c > 2) continue;
      let acc = 0;
      for (let i = 0; i < r.p.length - 2; i += 2) {
        const x1 = r.p[i];
        const z1 = r.p[i + 1];
        const dx = r.p[i + 2] - x1;
        const dz = r.p[i + 3] - z1;
        const l2 = dx * dx + dz * dz;
        const len = Math.sqrt(l2);
        let t = l2 > 0 ? ((nx - x1) * dx + (nz - z1) * dz) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(nx - (x1 + dx * t), nz - (z1 + dz * t));
        if (d < bd) {
          bd = d;
          best = { road: r, pts: r.p, s0: acc + len * t };
        }
        acc += len;
      }
    }
    if (!best) return null;
    // keep the row of cars on this polyline
    const total = polylineLength(best.pts);
    const half = (Math.ceil(this.vehicleCount / 2) * 6.4) / 2 + 3;
    best.s0 = Math.min(Math.max(best.s0, half), Math.max(half, total - half));
    return best;
  }

  /* ================================================================ palms along streets + simplified park trees */

  private buildTrees(): void {
    const palmRaw: Array<[number, number]> = [];
    const treeRaw: Array<[number, number]> = [];
    const thinZones = (this.cfg.treeThinZones ?? []).map((z) => ({ ...z, kept: [] as Array<[number, number]> }));
    const acceptInThinZones = (x: number, z: number): boolean => {
      for (const zone of thinZones) {
        if (x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ) {
          for (const [kx, kz] of zone.kept) {
            if (Math.hypot(kx - x, kz - z) < zone.minSpacing) return false;
          }
          zone.kept.push([x, z]);
        }
      }
      return true;
    };

    // 1. Palm colonnades along major boulevards
    const blvdPalms = collectBoulevardPalms(
      this.map.roads,
      this.cfg.play,
      (x, z, r) => this.isFree(x, z, r),
      (x, z) => {
        const rd = this.roadAt(x, z, 14);
        return !!rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 + 0.45;
      },
      this.cfg.palmBoulevards
    );
    for (const p of blvdPalms) {
      if (acceptInThinZones(p[0], p[1])) palmRaw.push(p);
    }

    // 2. OSM trees: along streets -> mostly palms; deeper in parks/clusters/courtyards -> classic simplified trees
    const t = this.map.trees;
    for (let i = 0; i < t.length; i += 2) {
      const x = t[i];
      const z = t[i + 1];
      if (!acceptInThinZones(x, z)) continue;
      const rd = this.roadAt(x, z, 18);
      const alongStreet = Boolean(rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 + 7.5);
      const r = hash(i * 17 + 31);
      if (alongStreet && r < 0.82) palmRaw.push([x, z]);
      else if (!alongStreet && r < 0.14) palmRaw.push([x, z]);
      else treeRaw.push([x, z]);
    }

    // 3. Larger parks & wooded clusters -> mostly simplified leafy trees with occasional palms
    let seed = 99;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (const g of this.map.green) {
      if (g.k === 3) continue;
      const a = Math.abs(ringArea(g.o));
      if (a < 900) continue;
      const density = g.k === 2 ? 1 / 240 : 1 / 1100;
      let x0 = 1e9;
      let x1 = -1e9;
      let z0 = 1e9;
      let z1 = -1e9;
      for (let i = 0; i < g.o.length; i += 2) {
        x0 = Math.min(x0, g.o[i]);
        x1 = Math.max(x1, g.o[i]);
        z0 = Math.min(z0, g.o[i + 1]);
        z1 = Math.max(z1, g.o[i + 1]);
      }
      const n = Math.min(85, Math.floor(a * density));
      for (let k = 0; k < n; k++) {
        const x = x0 + rnd() * (x1 - x0);
        const z = z0 + rnd() * (z1 - z0);
        if (!inBox(x, z, this.view)) continue;
        if (!inPoly(x, z, g.o)) continue;
        const rd = this.roadAt(x, z, 14);
        if (rd && rd.dist < rd.road.w / 2 + 2.5) continue;
        if (!acceptInThinZones(x, z)) continue;
        if (rnd() < 0.18) palmRaw.push([x, z]);
        else treeRaw.push([x, z]);
      }
    }

    // 4. City-specific extra palms & trees for otherwise bare lawns
    for (const extra of this.cfg.extraTrees ?? []) {
      if (extra.kind === 'palm') palmRaw.push([extra.x, extra.z]);
      else treeRaw.push([extra.x, extra.z]);
    }

    const keepPoint = ([x, z]: [number, number]) => {
      if (!inBox(x, z, this.view)) return false;
      const rd = this.roadAt(x, z, 12);
      if (rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 + 0.35) return false;
      const sa = this.sixtArea;
      if (sa && Math.hypot(x - sa.x, z - sa.z) < sa.r) return false;
      for (const zc of this.landmarkKeepClear) {
        if (Math.hypot(x - zc.x, z - zc.z) < zc.r) return false;
      }
      if (!inBox(x, z, this.cfg.play, -10)) {
        for (let i = 0; i < this.edgeBuildingBoxes.length; i++) {
          if (inBox(x, z, this.edgeBuildingBoxes[i], 1.8)) return false;
        }
      }
      return true;
    };

    const keepPalms = palmRaw.filter(keepPoint);
    const keepTrees = treeRaw.filter(keepPoint);

    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const v = new THREE.Vector3();

    // --- A) Roadside & accent tropical palms
    if (keepPalms.length) {
      const trunkG = createPalmTrunkGeometry();
      const crownG = createPalmCrownGeometry();
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#8a6850', roughness: 0.9, metalness: 0.0 });
      const frondMat = createPalmFrondMaterial(this.palmWind);
      const tip = new THREE.Vector3();
      const palmInstances: Array<{ matrices: THREE.Matrix4[]; color: THREE.Color }> = [];

      keepPalms.forEach(([x, z], i) => {
        const r1 = hash(i * 13 + 5);
        const r2 = hash(i * 29 + 11);
        const r3 = hash(i * 53 + 3);
        const yaw = r3 * Math.PI * 2;
        const scaleXZ = 0.88 + r2 * 0.36;
        const scaleY = 0.85 + r1 * 0.48;
        q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);

        const trunk = new THREE.Matrix4().compose(v.set(x, -0.05, z), q, s.set(scaleXZ, scaleY, scaleXZ));
        tip.set(PALM_TIP_LOCAL.x * scaleXZ, PALM_TIP_LOCAL.y * scaleY - 0.05, 0).applyQuaternion(q);
        const crown = new THREE.Matrix4().compose(
          v.set(x + tip.x, tip.y, z + tip.z),
          q,
          s.setScalar(0.92 + r2 * 0.34)
        );
        const color = new THREE.Color().setHSL(0.28 + r3 * 0.09, 0.52 + r2 * 0.24, 0.28 + r1 * 0.14);
        palmInstances.push({ matrices: [trunk, crown], color });
        if (inBox(x, z, this.cfg.play, 10)) this.physics.addStaticCylinder(x, 2.0, z, 2.0, 0.28 * scaleXZ);
      });

      this.group.add(
        withStickerLabel(buildChunkedInstances(
          [
            { geometry: trunkG, material: trunkMat, castShadow: true, receiveShadow: false, useInstanceColor: false },
            { geometry: crownG, material: frondMat, castShadow: false, receiveShadow: false, useInstanceColor: true },
          ],
          palmInstances
        ), 'Palme')
      );
    }

    // --- B) Simplified low-poly classic trees in parks & plant clusters (~30 tris total per tree!)
    if (keepTrees.length) {
      const treeTrunkG = new THREE.CylinderGeometry(0.16, 0.28, 1, 5, 1, true);
      treeTrunkG.translate(0, 0.5, 0);
      const treeCrownG = new THREE.IcosahedronGeometry(1, 0); // 20 tris instead of 80!
      const p = treeCrownG.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const px = p.getX(i);
        const py = p.getY(i);
        const pz = p.getZ(i);
        const k = 1 + 0.12 * Math.sin(px * 4.3 + py * 3.1) * Math.cos(pz * 3.9);
        p.setXYZ(i, px * k, py * k * 0.92, pz * k);
      }
      treeCrownG.computeVertexNormals();

      const treeTrunkMat = new THREE.MeshStandardMaterial({ color: '#5c4a3a', roughness: 1.0 });
      const treeCrownMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92 });
      const treeInstances: Array<{ matrices: THREE.Matrix4[]; color: THREE.Color }> = [];

      keepTrees.forEach(([x, z], i) => {
        const r1 = hash(i * 19 + 7);
        const r2 = hash(i * 31 + 13);
        const r3 = hash(i * 59 + 5);
        const th = 2.4 + r1 * 2.1;
        const cr = 2.3 + r2 * 2.0;
        q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, r3 * Math.PI * 2);
        const trunk = new THREE.Matrix4().compose(v.set(x, 0, z), q, s.set(1 + r2 * 0.5, th + cr * 0.35, 1 + r2 * 0.5));
        const crown = new THREE.Matrix4().compose(v.set(x, th + cr * 0.72, z), q, s.set(cr, cr * (0.92 + r1 * 0.32), cr));
        const color = new THREE.Color().setHSL(0.25 + r3 * 0.08 - (r1 > 0.88 ? 0.10 : 0), 0.44 + r2 * 0.2, 0.25 + r1 * 0.11);
        treeInstances.push({ matrices: [trunk, crown], color });
        if (inBox(x, z, this.cfg.play, 10)) this.physics.addStaticCylinder(x, 1.5, z, 1.5, 0.3);
      });

      this.group.add(
        withStickerLabel(buildChunkedInstances(
          [
            { geometry: treeTrunkG, material: treeTrunkMat, castShadow: true, receiveShadow: false, useInstanceColor: false },
            { geometry: treeCrownG, material: treeCrownMat, castShadow: false, receiveShadow: false, useInstanceColor: true },
          ],
          treeInstances
        ), 'Baum')
      );
    }
  }

  /* ================================================================ horizon */

  /** Vice City / Los Santos sunset horizon: purple hills, neon skyline & giant SIXTWOOD hillside sign */
  private buildHorizon(): void {
    this.horizon = buildGtaHorizon();
    this.group.add(this.horizon);
  }

  /* ================================================================ physics bounds */

  private buildPhysicsBounds(): void {
    // ground slab (top at y = 0) and invisible walls around the playable Altstadt
    const cx = (this.cfg.play.minX + this.cfg.play.maxX) / 2;
    const cz = (this.cfg.play.minZ + this.cfg.play.maxZ) / 2;
    const hx = (this.cfg.play.maxX - this.cfg.play.minX) / 2;
    const hz = (this.cfg.play.maxZ - this.cfg.play.minZ) / 2;
    // The slab is laid as 100 m tiles instead of one 2 x 2.3 km box: Rapier's shape casts lose
    // precision on very large shapes, which let the player's capsule sink ~20 cm into the ground
    // (tiles of 200 m and less hold it exactly; smaller ones only cost broad-phase time).
    const tile = 100;
    const nx = Math.ceil((2 * (hx + 200)) / tile);
    const nz = Math.ceil((2 * (hz + 200)) / tile);
    const x0 = cx - (nx * tile) / 2;
    const z0 = cz - (nz * tile) / 2;
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        this.physics.addStaticBox(x0 + (ix + 0.5) * tile, -0.5, z0 + (iz + 0.5) * tile, tile / 2, 0.5, tile / 2, 0.95, 0.02);
      }
    }
    // Invisible safety fallback walls tucked behind the recessed perimeter Palais line so cars
    // always physically collide with visible bollards/facades while never escaping out of bounds.
    const fallback = expandBox(this.cfg.play, 11.5);
    const fhx = (fallback.maxX - fallback.minX) / 2;
    const fhz = (fallback.maxZ - fallback.minZ) / 2;
    const h = 12;
    const t = 1;
    this.physics.addStaticBox(fallback.maxX + t, h / 2 - 1, cz, t, h, fhz + 4, 0.2, 0.1);
    this.physics.addStaticBox(fallback.minX - t, h / 2 - 1, cz, t, h, fhz + 4, 0.2, 0.1);
    this.physics.addStaticBox(cx, h / 2 - 1, fallback.maxZ + t, fhx + 4, h, t, 0.2, 0.1);
    this.physics.addStaticBox(cx, h / 2 - 1, fallback.minZ - t, fhx + 4, h, t, 0.2, 0.1);
  }

  /* ================================================================ minimap */

  private buildMinimap(): MinimapSource {
    // Cover PLAY + 180m margin (enough to fill the 320m minimap even at the boundary) at 0.85 px/m
    // on desktop or 0.55 px/m on phones (cuts mobile offscreen canvas memory by ~58%).
    const V = expandBox(this.cfg.play, 180);
    const k = detectMobileDevice() ? 0.55 : 0.85; // px per metre
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil((V.maxX - V.minX) * k);
    canvas.height = Math.ceil((V.maxZ - V.minZ) * k);
    const ctx = canvas.getContext('2d')!;
    const X = (x: number) => (x - V.minX) * k;
    const Z = (z: number) => (z - V.minZ) * k;
    // Sleek GTA V / Vice City high-contrast dark radar palette
    ctx.fillStyle = '#1b1d28';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const poly = (o: Ring, hs: Ring[] | undefined, fill: string) => {
      ctx.beginPath();
      for (const r of [o, ...(hs ?? [])]) {
        ctx.moveTo(X(r[0]), Z(r[1]));
        for (let i = 2; i < r.length; i += 2) ctx.lineTo(X(r[i]), Z(r[i + 1]));
        ctx.closePath();
      }
      ctx.fillStyle = fill;
      ctx.fill('evenodd');
    };
    for (const g of this.map.green) poly(g.o, g.hs, '#236647');
    for (const w of this.map.water) poly(w.o, w.hs, '#1dbcd0');
    for (const a of this.map.areas) poly(a.o, a.hs, '#2d3042');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const line = (p: Ring, w: number, color: string) => {
      ctx.beginPath();
      ctx.moveTo(X(p[0]), Z(p[1]));
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(X(p[i]), Z(p[i + 1]));
      ctx.lineWidth = w;
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    for (const r of this.map.roads) if (r.c === 4) line(r.p, 1, '#3b3e52');
    for (const r of this.map.roads) if (r.c === 3) line(r.p, Math.max(2, r.w * k), '#555b70');
    for (const r of this.map.roads) if (r.c <= 2) line(r.p, Math.max(2.2, r.w * k), r.c === 2 ? '#d4d9e8' : '#8e96ad');
    // Draw curved turnaround rondells & forecourt plazas onto the minimap radar
    for (const p of this.edgePlazas) {
      if (p.asphaltFlare) poly(p.asphaltFlare, undefined, '#d4d9e8');
      poly(p.promenadeSlab, undefined, '#3a3f54');
      if (p.rondell) {
        ctx.beginPath();
        ctx.arc(X(p.rondell.x), Z(p.rondell.z), p.rondell.radius * k, 0, Math.PI * 2);
        ctx.fillStyle = '#236647';
        ctx.fill();
        if (p.rondell.hasFountain) {
          ctx.beginPath();
          ctx.arc(X(p.rondell.x), Z(p.rondell.z), Math.max(1.5, p.rondell.radius * 0.5 * k), 0, Math.PI * 2);
          ctx.fillStyle = '#1dbcd0';
          ctx.fill();
        }
      }
    }
    for (const b of this.buildings) if (!b.p && b.k !== 'roof') poly(b.o, b.hs, '#12131c');
    // outside the playable Altstadt: dimmed
    ctx.fillStyle = 'rgba(14, 10, 24, 0.62)';
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.rect(X(this.cfg.play.minX), Z(this.cfg.play.maxZ), (this.cfg.play.maxX - this.cfg.play.minX) * k, -(this.cfg.play.maxZ - this.cfg.play.minZ) * k);
    ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(255, 72, 176, 0.85)';
    ctx.lineWidth = 3;
    ctx.strokeRect(X(this.cfg.play.minX), Z(this.cfg.play.minZ), (this.cfg.play.maxX - this.cfg.play.minX) * k, (this.cfg.play.maxZ - this.cfg.play.minZ) * k);
    // SIXT station marker
    if (this.sixtArea) {
      const sx = X(this.sixtArea.x);
      const sz = Z(this.sixtArea.z);
      ctx.fillStyle = '#ff5f00';
      ctx.fillRect(sx - 9, sz - 9, 18, 18);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 9px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('SIXT', sx, sz + 3);
    }
    return {
      canvas,
      minX: V.minX,
      minZ: V.minZ,
      pxPerMeter: k,
      followPlayer: true,
      viewMeters: 320,
      centerX: 0,
      centerZ: 0,
      backgroundColor: '#1b1d28',
      landmarks: this.landmarks.map((l) => ({
        name: l.n,
        x: l.x,
        z: l.z,
        featured: Boolean(l.featured),
      })),
    };
  }

  /* ================================================================ queries */

  /** Is a circle clear of building walls? */
  private isFree(x: number, z: number, r: number): boolean {
    const C = this.CELL;
    for (let gx = Math.floor((x - r) / C); gx <= Math.floor((x + r) / C); gx++) {
      for (let gz = Math.floor((z - r) / C); gz <= Math.floor((z + r) / C); gz++) {
        const list = this.segGrid.get(gx * 100003 + gz);
        if (!list) continue;
        for (const id of list) {
          const i = id * 4;
          const S = this.segs;
          if (distToSegment(x, z, S[i], S[i + 1], S[i + 2], S[i + 3]) < r) return false;
        }
      }
    }
    const bList = this.bldgGrid.get(Math.floor(x / this.BCELL) * 100003 + Math.floor(z / this.BCELL));
    if (bList) {
      for (let i = 0; i < bList.length; i++) {
        if (inPoly(x, z, bList[i])) return false;
      }
    }
    return true;
  }

  /** Distance from (x, z) to the nearest edge of any car road (class 0-2); negative = on the asphalt. */
  private drivableClearance(x: number, z: number): number {
    const cell = this.RCELL;
    const gx = Math.floor(x / cell);
    const gz = Math.floor(z / cell);
    const S = this.roadSegs;
    let best = Infinity;
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iz = gz - 1; iz <= gz + 1; iz++) {
        const list = this.roadGrid.get(ix * 100003 + iz);
        if (!list) continue;
        for (const id of list) {
          const i = id * 5;
          const road = this.map.roads[S[i + 4]];
          if (road.c > 2) continue;
          const d = distToSegment(x, z, S[i], S[i + 1], S[i + 2], S[i + 3]) - road.w / 2;
          if (d < best) best = d;
        }
      }
    }
    return best;
  }

  /** Nearest drivable road within maxDist */
  private roadAt(x: number, z: number, maxDist = 30, named = false): RoadHit | null {
    const cell = this.RCELL;
    let best: RoadHit | null = null;
    let bd = maxDist;
    const R = Math.ceil(maxDist / cell);
    const gx = Math.floor(x / cell);
    const gz = Math.floor(z / cell);
    for (let ix = gx - R; ix <= gx + R; ix++) {
      for (let iz = gz - R; iz <= gz + R; iz++) {
        const list = this.roadGrid.get(ix * 100003 + iz);
        if (!list) continue;
        for (const id of list) {
          const i = id * 5;
          const S = this.roadSegs;
          const road = this.map.roads[S[i + 4]];
          if (named && !road.n) continue;
          const dx = S[i + 2] - S[i];
          const dz = S[i + 3] - S[i + 1];
          const l2 = dx * dx + dz * dz;
          let t = l2 > 0 ? ((x - S[i]) * dx + (z - S[i + 1]) * dz) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const px = S[i] + dx * t;
          const pz = S[i + 1] + dz * t;
          const d = Math.hypot(x - px, z - pz);
          if (d < bd) {
            bd = d;
            best = { road, dist: d, x: px, z: pz, dx, dz };
          }
        }
      }
    }
    return best;
  }

  private district(x: number, z: number): string {
    return this.cfg.district(x, z);
  }

  /* ================================================================ upgrade run + routing */

  /**
   * The upgrade run follows Ludwigstraße from just north of the SIXT station up to the
   * university (before it narrows at the Siegestor): its OSM pieces are chained into one line.
   */
  /**
   * A named street that leaves the run and comes back to it (a half-circle around a square):
   * the shortest chain of its pieces between the two points where it touches the run.
   */
  private runLoop(name: string, run: number[]): { pts: number[]; side: -1 | 1 } | null {
    const pieces = this.map.roads.filter((r) => r.n === name && r.c <= 2).map((r) => r.p);
    if (!pieces.length) return null;
    const key = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
    const nodes = new Map<string, { x: number; z: number }>();
    const adj = new Map<string, Array<{ to: string; pts: number[]; len: number }>>();
    const link = (a: string, b: string, pts: number[]) => {
      if (!adj.has(a)) adj.set(a, []);
      adj.get(a)!.push({ to: b, pts, len: polylineLength(pts) });
    };
    for (const p of pieces) {
      const a = key(p[0], p[1]);
      const b = key(p[p.length - 2], p[p.length - 1]);
      nodes.set(a, { x: p[0], z: p[1] });
      nodes.set(b, { x: p[p.length - 2], z: p[p.length - 1] });
      const rev: number[] = [];
      for (let i = p.length - 2; i >= 0; i -= 2) rev.push(p[i], p[i + 1]);
      link(a, b, p);
      link(b, a, rev);
    }
    // where the loop touches the run, with the run progress there
    const touch: Array<{ k: string; s: number; lateral: number }> = [];
    for (const [k, n] of nodes) {
      let acc = 0;
      for (let i = 0; i < run.length - 2; i += 2) {
        const dx = run[i + 2] - run[i];
        const dz = run[i + 3] - run[i + 1];
        const len = Math.hypot(dx, dz);
        const t = len > 0 ? Math.max(0, Math.min(1, ((n.x - run[i]) * dx + (n.z - run[i + 1]) * dz) / (len * len))) : 0;
        if (Math.hypot(run[i] + dx * t - n.x, run[i + 1] + dz * t - n.z) < 2.5) {
          touch.push({ k, s: acc + len * t, lateral: 0 });
          break;
        }
        acc += len;
      }
    }
    if (touch.length < 2) return null;
    touch.sort((a, b) => a.s - b.s);
    const from = touch[0].k;
    const to = touch[touch.length - 1].k;
    // Dijkstra over the few pieces
    const dist = new Map<string, number>([[from, 0]]);
    const prev = new Map<string, { k: string; pts: number[] }>();
    const open = new Set([from]);
    while (open.size) {
      let cur = '';
      let best = Infinity;
      for (const k of open) if ((dist.get(k) ?? Infinity) < best) {
        best = dist.get(k)!;
        cur = k;
      }
      open.delete(cur);
      if (cur === to) break;
      for (const e of adj.get(cur) ?? []) {
        const nd = best + e.len;
        if (nd < (dist.get(e.to) ?? Infinity)) {
          dist.set(e.to, nd);
          prev.set(e.to, { k: cur, pts: e.pts });
          open.add(e.to);
        }
      }
    }
    if (!prev.has(to)) return null;
    const chain: number[][] = [];
    for (let k = to; k !== from; k = prev.get(k)!.k) chain.unshift(prev.get(k)!.pts);
    const pts: number[] = chain[0].slice();
    for (const c of chain.slice(1)) pts.push(...c.slice(2));
    // which side of the drive direction the loop bulges to
    let far = 0;
    let side: -1 | 1 = 1;
    const a = samplePolyline(run, touch[0].s);
    for (let i = 0; i < pts.length; i += 2) {
      const lat = (pts[i] - a.x) * -a.dz + (pts[i + 1] - a.z) * a.dx;
      if (Math.abs(lat) > far) {
        far = Math.abs(lat);
        side = lat < 0 ? -1 : 1;
      }
    }
    return { pts, side };
  }

  private buildUpsellRunPath(): UpsellRunPath | null {
    const cfg = this.cfg;
    const ITEM_DRIVE_START = cfg.itemDriveStart;
    const ITEM_DRIVE_END = cfg.itemDriveEnd;
    const minW = cfg.runMinWidth;
    // Odeonsplatz pickup corridor + Ludwigstraße northbound up to the Siegestor
    const roads = this.map.roads.filter(
      (r) =>
        (r.n === cfg.itemDriveStreet || r.n === cfg.sixtStreet || (!!r.n && !!cfg.runStreets?.includes(r.n))) &&
        r.c === 2 &&
        r.w >= 7
    );
    const pieces = roads.map((r) => r.p.slice());
    if (!pieces.length) return null;
    const rev = (p: number[]) => {
      const r: number[] = [];
      for (let i = p.length - 2; i >= 0; i -= 2) r.push(p[i], p[i + 1]);
      return r;
    };
    // start with the piece the station stands on; drive direction north (z decreasing)
    let start = 0;
    let bd = Infinity;
    pieces.forEach((p, i) => {
      if (roads[i].w < minW) return;
      for (let k = 0; k < p.length; k += 2) {
        const d = Math.hypot(p[k] - cfg.sixtNear.x, p[k + 1] - cfg.sixtNear.z);
        if (d < bd) {
          bd = d;
          start = i;
        }
      }
    });
    let path = pieces[start];
    if ((path[path.length - 2] - path[0]) * cfg.driveDir.x + (path[path.length - 1] - path[1]) * cfg.driveDir.z < 0) path = rev(path);
    // carriageway width per segment (the boulevard narrows towards the university)
    let segW: number[] = new Array(path.length / 2 - 1).fill(roads[start].w);
    const used = new Set([start]);
    const near = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz) < 2;
    for (let guard = 0; guard < 40; guard++) {
      const ex = path[path.length - 2];
      const ez = path[path.length - 1];
      let found = -1;
      let flip = false;
      // a piece that starts here wins (northbound one-way); a two-way boulevard piece may be reversed
      pieces.forEach((p, i) => {
        if (used.has(i) || found >= 0) return;
        if (near(p[0], p[1], ex, ez)) found = i;
      });
      if (found < 0) {
        pieces.forEach((p, i) => {
          if (used.has(i) || found >= 0 || roads[i].w < minW) return;
          if (near(p[p.length - 2], p[p.length - 1], ex, ez)) {
            found = i;
            flip = true;
          }
        });
      }
      if (found < 0) break;
      used.add(found);
      const next = flip ? rev(pieces[found]) : pieces[found];
      path = path.concat(next.slice(2));
      segW = segW.concat(new Array(next.length / 2 - 1).fill(roads[found].w));
    }
    // Cut from right before Ludwigstraße / Rheinbergerstraße (Item Drive Start Gate) to the Siegestor
    const total = polylineLength(path);
    const projectAlong = (tx: number, tz: number) => {
      let acc = 0;
      let best = Infinity;
      let sBest = 0;
      for (let i = 0; i < path.length - 2; i += 2) {
        const dx = path[i + 2] - path[i];
        const dz = path[i + 3] - path[i + 1];
        const l2 = dx * dx + dz * dz;
        const len = Math.sqrt(l2);
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((tx - path[i]) * dx + (tz - path[i + 1]) * dz) / l2)) : 0;
        const d = Math.hypot(path[i] + dx * t - tx, path[i + 1] + dz * t - tz);
        if (d < best) {
          best = d;
          sBest = acc + len * t;
        }
        acc += len;
      }
      return sBest;
    };
    const sStart = projectAlong(ITEM_DRIVE_START.x, ITEM_DRIVE_START.z);
    const from = Math.max(0, sStart - 8);
    // leave the northbound carriageway in a smooth curve onto the Siegestor's axis and finish in
    // its open centre arch
    const G = cfg.finishGate;
    const south = { x: Math.sin(G.yaw), z: Math.cos(G.yaw) };
    const along = (d: number) => ({ x: G.x + south.x * d, z: G.z + south.z * d });
    const leave = along(cfg.gateLeadIn);
    let to = total - 4;
    {
      let acc = 0;
      let best = Infinity;
      for (let i = 0; i < path.length - 2; i += 2) {
        const dx = path[i + 2] - path[i];
        const dz = path[i + 3] - path[i + 1];
        const l2 = dx * dx + dz * dz;
        const len = Math.sqrt(l2);
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((leave.x - path[i]) * dx + (leave.z - path[i + 1]) * dz) / l2)) : 0;
        const d = Math.hypot(path[i] + dx * t - leave.x, path[i + 1] + dz * t - leave.z);
        if (d < best) {
          best = d;
          to = acc + len * t;
        }
        acc += len;
      }
      if (best > 15) to = total - 4;
    }
    const gateway = to < total - 4;
    if (to - from < 200) return null;
    const out: number[] = [];
    const widths: number[] = [];
    const a = samplePolyline(path, from);
    out.push(a.x, a.z);
    let acc = 0;
    for (let i = 0; i < path.length - 2; i += 2) {
      const start = acc;
      acc += Math.hypot(path[i + 2] - path[i], path[i + 3] - path[i + 1]);
      if (acc > from && start < to) widths.push(segW[i / 2]);
      if (acc > from && acc < to) out.push(path[i + 2], path[i + 3]);
    }
    const b = samplePolyline(path, to);
    out.push(b.x, b.z);
    if (!gateway) return { pts: out, width: Math.min(...widths), widths, name: cfg.itemDriveStreet };

    // cubic curve from the carriageway onto the arch axis, then straight through the gate
    const lane = 7.2;
    const p3 = along(16);
    const c1 = { x: b.x + b.dx * 16, z: b.z + b.dz * 16 };
    const c2 = along(30);
    const corridor: number[] = [];
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      const u = 1 - t;
      out.push(
        u * u * u * b.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
        u * u * u * b.z + 3 * u * u * t * c1.z + 3 * u * t * t * c2.z + t * t * t * p3.z
      );
      widths.push(lane);
    }
    for (const d of [0, -14]) {
      const q = along(d);
      out.push(q.x, q.z);
      widths.push(lane);
    }
    // no lamps / benches on the way through the square
    for (let i = out.length - 2 * 15; i < out.length; i += 2) corridor.push(out[i], out[i + 1]);
    this.upsellCorridor = corridor;
    // the two half-circles around the university fountains: side loops left and right of the run
    const branches: Array<{ pts: number[]; side: -1 | 1 }> = [];
    for (const name of cfg.runLoops) {
      const loop = this.runLoop(name, out);
      if (loop) branches.push(loop);
    }
    // Level 4 Insurance Point dead-center on the Ludwigstraße boulevard axis between Item Drive End and Siegestor
    const ipDx = G.x - ITEM_DRIVE_END.x;
    const ipDz = G.z - ITEM_DRIVE_END.z;
    const ipLen = Math.hypot(ipDx, ipDz) || 1;
    const ipDirX = ipDx / ipLen;
    const ipDirZ = ipDz / ipLen;
    const ipOffset = 45;
    const insurancePoint = {
      x: ITEM_DRIVE_END.x + ipDirX * ipOffset,
      z: ITEM_DRIVE_END.z + ipDirZ * ipOffset,
      width: ITEM_DRIVE_END.width,
      dx: ipDirX,
      dz: ipDirZ,
    };
    // Keep lamps/palms clear of Item Drive gates and the Insurance Point
    this.landmarkKeepClear.push(
      { x: ITEM_DRIVE_START.x, z: ITEM_DRIVE_START.z, r: 10 },
      { x: ITEM_DRIVE_END.x, z: ITEM_DRIVE_END.z, r: 10 },
      { x: insurancePoint.x, z: insurancePoint.z, r: 10 }
    );
    return {
      pts: out,
      width: Math.min(...widths),
      widths,
      name: cfg.itemDriveStreet,
      itemDriveStart: { x: ITEM_DRIVE_START.x, z: ITEM_DRIVE_START.z },
      itemDriveEnd: {
        x: ITEM_DRIVE_END.x,
        z: ITEM_DRIVE_END.z,
        width: ITEM_DRIVE_END.width,
        dx: ITEM_DRIVE_END.dx,
        dz: ITEM_DRIVE_END.dz,
      },
      insurancePoint,
      finishGate: { x: G.x, z: G.z, yaw: G.yaw, depth: G.depth, width: G.archWidth, height: G.archHeight },
      finishGateName: cfg.finishGateName,
      branches,
    };
  }

  /**
   * Roads for AI traffic (police patrols, civilian cars): residential and main roads clipped inside
   * the playable area. Bridges count: the world is flat, a bridge is a road across the water.
   */
  public getTrafficRoads(edgeMargin: number): TrafficRoad[] {
    const out: TrafficRoad[] = [];
    const inside = (x: number, z: number) => inBox(x, z, this.cfg.play, -edgeMargin);
    for (const r of this.map.roads) {
      if (r.c < 1 || r.c > 2) continue;
      for (const p of clipRoadLine(r.p, inside)) out.push({ p, w: r.w, l: r.l, o: r.o === 1, c: r.c });
    }
    return out;
  }

  /** Walkway & obstacle queries for Munich pedestrian NPCs (sidewalks, pedestrian zones, parks) */
  public getPedestrianData(edgeMargin: number): PedestrianMapInput {
    const bounds = {
      minX: this.cfg.play.minX + edgeMargin,
      maxX: this.cfg.play.maxX - edgeMargin,
      minZ: this.cfg.play.minZ + edgeMargin,
      maxZ: this.cfg.play.maxZ - edgeMargin,
    };
    const inside = (x: number, z: number) =>
      x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
    const roads: PedestrianRoad[] = [];
    for (const r of this.map.roads) {
      if (r.c < 1 || r.c > 4 || r.b) continue;
      let cur: number[] = [];
      const flush = () => {
        if (cur.length >= 4) roads.push({ p: cur, w: r.w, c: r.c, o: r.o === 1, n: r.n });
        cur = [];
      };
      for (let i = 0; i < r.p.length; i += 2) {
        if (inside(r.p[i], r.p[i + 1])) cur.push(r.p[i], r.p[i + 1]);
        else flush();
      }
      flush();
    }

    const keepClear: KeepClearDisc[] = [];
    if (this.sixtStandSpot) keepClear.push(this.sixtStandSpot);
    for (const v of this.vehicleSpawns) keepClear.push({ x: v.x, z: v.z, r: 2.5 });
    for (const zc of this.landmarkKeepClear) {
      // Only include small monument/fountain footprints (skip the wide 4.5 m upsell corridor discs)
      if (zc.r <= 4.0) keepClear.push(zc);
    }

    return {
      roads,
      bounds,
      isClearOfBuildings: (x, z, r) => this.isFree(x, z, r),
      isInWater: (x, z) => this.isInWater(x, 0, z),
      isOnCarriageway: (x, z, pad = 0.35) => {
        const rd = this.roadAt(x, z, 14);
        return !!rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 + pad;
      },
      carriagewayDirAt: (x, z, maxDist = 14) => {
        const rd = this.roadAt(x, z, maxDist);
        if (!rd || rd.road.c > 2) return null;
        const l = Math.hypot(rd.dx, rd.dz) || 1;
        return { dx: rd.dx / l, dz: rd.dz / l, w: rd.road.w };
      },
      keepClear,
    };
  }

  public findRoute(fromX: number, fromZ: number, toX: number, toZ: number): number[] | null {
    return this.getRouter().findRoute(fromX, fromZ, toX, toZ);
  }

  public roadPointAhead(
    x: number,
    z: number,
    hx: number,
    hz: number,
    dist: number,
    maxSnap?: number
  ): { x: number; z: number; dx: number; dz: number } | null {
    return this.getRouter().pointAhead(x, z, hx, hz, dist, maxSnap);
  }

  private getRouter(): RoadRouter {
    if (!this.router) {
      const lines: number[][] = [];
      const inside = (x: number, z: number) => inBox(x, z, this.cfg.play, -3);
      for (const r of this.map.roads) {
        if (r.c > 2) continue;
        let cur: number[] = [];
        for (let i = 0; i < r.p.length; i += 2) {
          if (inside(r.p[i], r.p[i + 1])) {
            cur.push(r.p[i], r.p[i + 1]);
          } else {
            if (cur.length >= 4) lines.push(cur);
            cur = [];
          }
        }
        if (cur.length >= 4) lines.push(cur);
      }
      this.router = new RoadRouter(lines);
    }
    return this.router;
  }

  public getLocationName(x: number, z: number): string {
    const sa = this.sixtArea;
    if (sa && Math.hypot(x - sa.x, z - sa.z) < sa.r) return this.cfg.sixtLabel;
    const rd = this.roadAt(x, z, 25, true);
    if (rd && rd.dist < rd.road.w / 2 + 6) return rd.road.n!;
    return this.district(x, z);
  }

  public isOnRoadSurface(x: number, z: number): boolean {
    const rd = this.roadAt(x, z, 15);
    return !!rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 - 0.5;
  }

  public isInWater(x: number, y: number, z: number): boolean {
    if (y > 1.5) return false;
    let wet = false;
    for (const w of this.waterPolys) {
      if (inPoly(x, z, w.o) && !(w.hs && w.hs.some((h) => inPoly(x, z, h)))) {
        wet = true;
        break;
      }
    }
    if (!wet) return false;
    // bridges are roads over the water
    const rd = this.roadAt(x, z, 20);
    return !(rd && rd.dist < rd.road.w / 2 + 1);
  }

  public landmarkNear(x: number, z: number): string | null {
    let best: string | null = null;
    let bd = 70;
    for (const l of this.landmarks) {
      const d = Math.hypot(l.x - x, l.z - z);
      if (d < bd) {
        bd = d;
        best = l.n;
      }
    }
    return best;
  }

  public getDriveOffRoute(): Array<{ x: number; z: number }> {
    return this.driveOffRoute;
  }

  public getDonutPlaza(x: number, z: number, maxDist: number): DonutPlaza | null {
    let best: EdgePlaza | null = null;
    let bestD = maxDist;
    for (const p of this.edgePlazas) {
      if (!p.rondell) continue;
      const d = Math.hypot(p.rondell.x - x, p.rondell.z - z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (!best || !best.rondell) return null;
    const rd = best.rondell;
    return {
      x: rd.x,
      z: rd.z,
      islandRadius: rd.radius,
      // edgeBuildings only places a rondell where this ring around it is free of buildings
      clearRadius: rd.radius + 6.4,
      obstacles: [
        ...best.bollards.map((b) => ({ x: b.x, z: b.z, r: 0.25 })),
        ...best.lamps.map((l) => ({ x: l.x, z: l.z, r: 0.3 })),
        ...best.planters.map((pl) => ({ x: pl.x, z: pl.z, r: 1.2 })),
        ...best.umbrellas.map((u) => ({ x: u.x, z: u.z, r: 1.5 })),
      ],
    };
  }

  /**
   * Selects a tasteful, well-spaced set of street-facing Munich building walls
   * (especially around the SIXT station on Ludwigstraße, LMU/Siegestor, Odeonsplatz,
   * and the Altstadt) for decorative SIXT stickers.
   */
  public getStickerWallSpots(): StickerWallSpot[] {
    interface Candidate {
      x: number;
      y: number;
      z: number;
      nx: number;
      nz: number;
      distSpawn: number;
      score: number;
      scale: number;
    }

    const candidates: Candidate[] = [];
    const sx = this.playerSpawn.x;
    const sz = this.playerSpawn.z;

    for (const b of this.buildings) {
      if (b.p || b.x || b.k === 'roof' || (b.mh && b.mh > 0.2)) continue;
      if (this.cfg.replacedBuildingIds.has(b.i)) continue;
      const ov = this.cfg.overrides[b.i];
      const effH = ov?.h ?? b.h;
      if (effH < 5.5) continue;

      const ring = b.ro ?? b.o;
      const sA = Math.sign(ringArea(ring)) || 1;
      const [cx, cz] = ringCentroid(ring);
      if (!inBox(cx, cz, this.cfg.play, -30)) continue;

      for (let i = 0, n = ring.length; i < n; i += 2) {
        const j = (i + 2) % n;
        const x1 = ring[i];
        const z1 = ring[i + 1];
        const x2 = ring[j];
        const z2 = ring[j + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 5.5) continue;

        // Outward normal (matches buildBuildings doRing)
        const nx = (dz / len) * sA;
        const nz = (-dx / len) * sA;

        // Sample wall midpoint (slightly offset by building hash so stickers aren't all dead-center)
        const hRnd = hash(b.i * 31 + i * 7);
        const t = 0.35 + hRnd * 0.3;
        const mx = x1 + dx * t;
        const mz = z1 + dz * t;

        // Verify outward side is open sidewalk/street air (not facing an inner courtyard or neighboring wall)
        if (!this.isFree(mx + nx * 1.1, mz + nz * 1.1, 0.35)) continue;
        if (!this.isFree(mx + nx * 2.6, mz + nz * 2.6, 0.5)) continue;

        // Must face a real street / boulevard within ~18m
        const rd = this.roadAt(mx + nx * 4.0, mz + nz * 4.0, 18);
        if (!rd || rd.road.c > 3) continue;

        const distSpawn = Math.hypot(mx - sx, mz - sz);
        // Prefer prominent streets: Ludwigstraße near SIXT station, LMU/Siegestor corridor, and Altstadt
        const onLudwig = !!rd.road.n && this.cfg.stickerStreets.has(rd.road.n);
        const score =
          (distSpawn < 95 ? 100 - distSpawn * 0.5 : 0) +
          (onLudwig ? 35 : 0) +
          (rd.road.c <= 2 ? 15 : 0) +
          Math.min(12, len * 0.4);

        const y = 1.9 + hash(b.i * 13 + i) * 0.85;
        const scale = 0.92 + hash(b.i * 19 + i) * 0.25;
        candidates.push({ x: mx, y, z: mz, nx, nz, distSpawn, score, scale });
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    const chosen: StickerWallSpot[] = [];
    const pickZone = (
      filter: (c: Candidate) => boolean,
      maxCount: number,
      minSpacing: number
    ) => {
      let added = 0;
      for (const c of candidates) {
        if (added >= maxCount) break;
        if (!filter(c)) continue;
        let tooClose = false;
        for (const p of chosen) {
          if (Math.hypot(p.x - c.x, p.z - c.z) < minSpacing) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
        chosen.push({ x: c.x, y: c.y, z: c.z, nx: c.nx, nz: c.nz, scale: c.scale });
        added++;
      }
    };

    // 1. Immediately visible near the SIXT station & player spawn on Ludwigstraße (7 tasteful spots)
    pickZone((c) => c.distSpawn >= 8 && c.distSpawn <= 95, 7, 20);
    // 2. Along the Ludwigstraße corridor (Odeonsplatz <-> LMU <-> Siegestor) (7 spots)
    pickZone((c) => c.distSpawn > 95 && c.distSpawn <= 420, 7, 48);
    // 3. Scattered landmarks / Altstadt / Marienplatz / Stachus (8 spots)
    pickZone((c) => c.distSpawn > 420 && c.distSpawn <= 950, 8, 95);

    return chosen;
  }

  public update(elapsedTime: number, camera: THREE.Camera): void {
    this.palmWind.value = elapsedTime;
    if (this.horizon) this.horizon.position.set(camera.position.x, 0, camera.position.z);
    if (this.updateLandmarks) this.updateLandmarks(elapsedTime);
    if (this.landmarksOnCamera) this.landmarksOnCamera(camera.position);
    if (this.updateViceProps) this.updateViceProps(elapsedTime);
    if (this.updateSixtPopup) this.updateSixtPopup(elapsedTime);
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          (m as THREE.MeshStandardMaterial).map?.dispose();
          m.dispose();
        }
      }
    });
  }
}

/* ------------------------------------------------------------------ helpers */

function gridInsert(
  grid: Map<number, number[]>,
  cell: number,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  id: number,
  pad = 0
): void {
  const cx0 = Math.floor((Math.min(x1, x2) - pad) / cell);
  const cx1 = Math.floor((Math.max(x1, x2) + pad) / cell);
  const cz0 = Math.floor((Math.min(z1, z2) - pad) / cell);
  const cz1 = Math.floor((Math.max(z1, z2) + pad) / cell);
  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const k = cx * 100003 + cz;
      let a = grid.get(k);
      if (!a) grid.set(k, (a = []));
      a.push(id);
    }
  }
}

function distToSegment(x: number, z: number, x1: number, z1: number, x2: number, z2: number): number {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - x1) * dx + (z - z1) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (x1 + dx * t), z - (z1 + dz * t));
}

function polylineLength(p: Ring): number {
  let s = 0;
  for (let i = 0; i < p.length - 2; i += 2) s += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
  return s;
}

/** Point and unit direction at arc length s along a polyline (clamped) */
function samplePolyline(p: Ring, s: number): { x: number; z: number; dx: number; dz: number } {
  let acc = 0;
  const lastSeg = p.length - 4;
  for (let i = 0; i <= lastSeg; i += 2) {
    const dx = p[i + 2] - p[i];
    const dz = p[i + 3] - p[i + 1];
    const len = Math.hypot(dx, dz) || 1e-6;
    if (s <= acc + len || i === lastSeg) {
      const t = Math.max(0, Math.min(1, (s - acc) / len));
      return { x: p[i] + dx * t, z: p[i + 1] + dz * t, dx: dx / len, dz: dz / len };
    }
    acc += len;
  }
  return { x: p[0], z: p[1], dx: 0, dz: -1 };
}

/** Lets the browser render / handle input between build slices */
function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
