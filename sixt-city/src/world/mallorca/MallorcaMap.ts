import { perfOff } from '../../perfFlags';
import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import type { KeepClearDisc, PedestrianMapInput, PedestrianRoad } from '../../npcs/PedestrianNetwork';
import { clipRoadLine, type TrafficRoad } from '../../police/TrafficNetwork';
import type { UpsellRunPath } from '../../upsell/UpsellRun';
import { DonutPlaza, GameMap, MinimapSource, SpawnPose, StickerWallSpot } from '../GameMap';
import { RoadRouter } from '../RoadRouter';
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
} from '../munich/geometry';
import { cropToView, expandBox, inBox, repairBuildings, RepairedBuilding } from '../munich/crop';
import { buildChunkedInstances } from '../munich/chunkedInstances';
import { buildEdgeBuildings, EdgeApron, EdgePlaza } from '../munich/edgeBuildings';
import { buildEdgePlazaProps } from '../munich/edgePlazas';
import { blendCarriagewaySplits, normalizeMunichRoads } from '../munich/roadCleanup';
import { buildSixtStandPopup } from '../munich/SixtStandPopup';
import { buildMerchStore, findMerchStoreSpot, MERCH_STORE_NAME, MerchStoreSpot } from '../MerchStore';
import { ParkedCarBatch } from '../../vehicles/ParkedCarBatch';
import { markStaticSubtree } from '../../engine/staticSubtree';
import { buildMarkings, buildStreetFurniture, findJunctions, Junction } from '../munich/streetDetails';
import { Box, MunichPoly, MunichRoad } from '../munich/types';
import {
  collectBoulevardPalms,
  createPalmCrownGeometry,
  createPalmFrondMaterial,
  createPalmTrunkGeometry,
  PALM_TIP_LOCAL,
} from '../munich/viceCityProps';
import { buildAirfieldSurfaces } from './airfield';
import { airlinerSpots, buildAirliners, buildJetBridges } from './airliners';
import { createAirportBuildingMaterial, FACADE } from './airportBuildingMaterial';
import {
  buildControlTower,
  buildMallorcaHorizon,
  buildMallorcaLetters,
  buildPortaMallorca,
  buildRoundabout,
  buildTerminalDressing,
  GateSpec,
} from './airportLandmarks';
import { buildCanopyPosts, buildParkingLots } from './parkingLots';
import { MallorcaData } from './types';

interface RoadHit {
  road: MunichRoad;
  dist: number;
  x: number;
  z: number;
  dx: number;
  dz: number;
}

/* ------------------------------------------------------------------ palette */

// Mediterranean island palette: whitewash, marès sandstone, warm ochre and pastel
const WALLS = [
  '#f7f4ee', '#f2ebdf', '#efe2c8', '#e8d3ad', '#f4efe6', '#ead9bb', '#f6f1e8', '#e4cfa6',
  '#f1e6d2', '#efe9e0', '#ecdcc2', '#f5eadb', '#dfe6e4', '#f3e2cf',
].map((c) => new THREE.Color(c));
const ROOFS = ['#b6593a', '#a9512f', '#c0643e', '#9c4c32', '#b9653f'].map((c) => new THREE.Color(c));
const ROOF_FLAT = new THREE.Color('#d9d4ca');
const ROOF_INDUSTRIAL = new THREE.Color('#a7abb0');

/**
 * Playable area: the land side of Son Sant Joan — the terminal forecourt and departures kerb, the
 * multi-storey car park, the surface car parks, the airport ring road out to the Ma-19 junction —
 * plus the aprons beside the terminal piers. Everything beyond is a non-collidable backdrop.
 */
const PLAY: Box = { minX: -520, maxX: 430, minZ: -330, maxZ: 400 };
const BACKDROP = 340;

/** Wall height of the building collision mesh */
const COLLISION_WALL_HEIGHT = 10;

/** SIXT pop-up and fleet: on the departures road in front of the terminal */
const SIXT_NEAR = { x: 72, z: -128 };
const SIXT_NAME = 'SIXT Aeroport de Palma';
const RUN_NAME = 'Airport Drive';
/** OSM ids replaced by bespoke models */
const TOWER_PART_ID = 1433625940;
const TOWER_IDS = new Set<number>([TOWER_PART_ID]);
const MAIN_TERMINAL_ID = 200590950;
const PARKING_GARAGE_ID = 24415999;

/**
 * Palma de Mallorca Airport (Son Sant Joan, PMI; ~0.95 x 0.73 km playable) built from
 * OpenStreetMap data: terminal and piers, the multi-storey car park, surface car parks, the
 * airport roads, aprons, taxiways, runways and every aircraft stand, with procedural airliners,
 * boarding bridges, the control tower, palms and the Serra de Tramuntana on the horizon.
 * Map data © OpenStreetMap contributors (ODbL).
 */
export class MallorcaMap implements GameMap {
  public readonly id = 'mallorca' as const;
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

  private readonly map: MallorcaData;
  private readonly buildings: RepairedBuilding[];
  private readonly edgeAprons: EdgeApron[];
  private readonly edgePlazas: EdgePlaza[];
  private readonly edgeBuildingBoxes: Box[];
  private readonly physics: PhysicsWorld;
  private readonly view: Box;
  private junctions = new Map<string, Junction>();

  private readonly segs: number[] = [];
  private readonly segGrid = new Map<number, number[]>();
  private readonly CELL = 16;
  private readonly bldgGrid = new Map<number, Ring[]>();
  private readonly BCELL = 64;
  private readonly roadSegs: number[] = [];
  private readonly roadGrid = new Map<number, number[]>();
  private readonly RCELL = 40;

  private readonly landmarks: Array<{ n: string; x: number; z: number; featured?: boolean }> = [];
  private readonly waterPolys: MunichPoly[] = [];
  private horizon: THREE.Object3D | null = null;
  private readonly palmWind = { value: 0 };
  private sixtArea: { x: number; z: number; r: number } | null = null;
  private sixtStandSpot: { x: number; z: number; r: number } | null = null;
  private sixtPopup: THREE.Group | null = null;
  private driveOffRoute: Array<{ x: number; z: number }> = [];
  private landmarkKeepClear: Array<{ x: number; z: number; r: number }> = [];
  private upsellCorridor: number[] = [];
  /** the SIXT road (drive direction) and where the fleet stands on it */
  private sixtRoad: { road: MunichRoad; pts: Ring; segW: number[]; s0: number; w: number } | null = null;
  private gate: GateSpec | null = null;
  /** roundabout beyond the finish gate (finale donuts) */
  private roundabout: { x: number; z: number; island: number; clear: number } | null = null;
  private readonly aircraftDiscs: Array<{ x: number; z: number; r: number }> = [];
  private readonly lotRings: Ring[] = [];
  private readonly canopies: Array<{ ring: Ring; h: number }> = [];
  private terminalRing: Ring | null = null;

  public static prefetchData(): Promise<MallorcaData> {
    return fetch('/data/mallorca.json').then((res) => {
      if (!res.ok) throw new Error(`Mallorca map data missing (${res.status})`);
      return res.json() as Promise<MallorcaData>;
    });
  }

  public static async load(
    physics: PhysicsWorld,
    vehicleCount: number,
    onProgress?: (progress: number, stage: string) => void,
    prefetchedData?: Promise<MallorcaData>
  ): Promise<MallorcaMap> {
    const report = onProgress ?? (() => undefined);
    report(0.02, 'Loading Palma airport map data');
    const data = await (prefetchedData ?? MallorcaMap.prefetchData());
    report(0.15, 'Preparing Son Sant Joan');
    await yieldToBrowser();
    const map = new MallorcaMap(data, physics, vehicleCount);
    await map.build(report);
    return map;
  }

  private readonly vehicleCount: number;

  private constructor(data: MallorcaData, physics: PhysicsWorld, vehicleCount: number) {
    const m = data.meta;
    const box: Box = {
      minX: m.minX ?? -m.halfW,
      maxX: m.maxX ?? m.halfW,
      minZ: m.minZ ?? -m.halfH,
      maxZ: m.maxZ ?? m.halfH,
    };
    const v = expandBox(PLAY, BACKDROP);
    this.view = {
      minX: Math.max(v.minX, box.minX),
      maxX: Math.min(v.maxX, box.maxX),
      minZ: Math.max(v.minZ, box.minZ),
      maxZ: Math.min(v.maxZ, box.maxZ),
    };
    const cropped = cropToView(data, this.view);
    this.map = { ...cropped, lots: data.lots, aero: data.aero };
    this.map.roads = normalizeMunichRoads(this.map.roads, this.map.green);
    this.buildings = repairBuildings(this.map.buildings);
    const edge = buildEdgeBuildings(this.buildings, this.map.roads, PLAY, TOWER_IDS);
    // perimeter blocks: hangars and cargo sheds on the airside, Mallorcan whitewash / marès with
    // flat roof terraces on the land side
    const nearTaxiway = (x: number, z: number) => {
      for (const t of data.aero.taxiways) {
        for (let i = 0; i + 3 < t.p.length; i += 2) {
          if (distToSegment(x, z, t.p[i], t.p[i + 1], t.p[i + 2], t.p[i + 3]) < 40) return true;
        }
      }
      return false;
    };
    for (const b of edge.buildings) {
      const r = hash(b.i);
      const [cx, cz] = ringCentroid(b.o);
      const airside = data.aero.aprons.some((a) => inPoly(cx, cz, a.o)) || nearTaxiway(cx, cz);
      if (airside) {
        b.t = 'h';
        b.rs = 'flat';
        b.c = r < 0.5 ? '#dfe3e6' : '#c9d2da';
        b.rc = '#a7abb0';
        b.h = 14 + Math.floor(r * 3) * 2;
        continue;
      }
      b.c = WALLS[Math.floor(r * WALLS.length)].getStyle();
      if (r < 0.6) b.rs = 'flat';
    }
    this.buildings.push(...edge.buildings);
    this.edgeAprons = edge.aprons;
    this.edgePlazas = edge.plazas;
    this.edgeBuildingBoxes = edge.boxes;
    this.physics = physics;
    this.vehicleCount = vehicleCount;
    this.attribution = data.meta.attribution || '© OpenStreetMap contributors (ODbL)';
    this.group.name = 'PalmaAirport';
  }

  private async build(report: (progress: number, stage: string) => void): Promise<void> {
    report(0.2, 'Paving the forecourt');
    await yieldToBrowser();
    this.buildGround();
    report(0.28, 'Laying out the airfield');
    await yieldToBrowser();
    this.group.add(buildAirfieldSurfaces(this.map.aero, this.view));
    report(0.32, 'Raising the terminal');
    await yieldToBrowser();
    await this.buildBuildings((f) => report(0.32 + f * 0.38, 'Raising the terminal'));
    report(0.72, 'Setting up the SIXT station');
    await yieldToBrowser();
    this.placeSixtStation();
    this.upsellRun = this.buildUpsellRunPath();
    report(0.76, 'Parking the aircraft');
    await yieldToBrowser();
    this.buildAirside();
    this.buildLandmarks();
    report(0.82, 'Filling the car parks');
    await yieldToBrowser();
    this.buildCarParks();
    for (const p of this.edgePlazas) {
      if (p.rondell) this.landmarkKeepClear.push({ x: p.rondell.x, z: p.rondell.z, r: p.rondell.radius + 9.5 });
      this.landmarkKeepClear.push({ x: p.x, z: p.z, r: Math.max(8, p.spanWidth * 0.55) });
    }
    for (let i = 0; i + 3 < this.upsellCorridor.length; i += 2) {
      const ax = this.upsellCorridor[i];
      const az = this.upsellCorridor[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(this.upsellCorridor[i + 2] - ax, this.upsellCorridor[i + 3] - az) / 3));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        this.landmarkKeepClear.push({ x: ax + (this.upsellCorridor[i + 2] - ax) * t, z: az + (this.upsellCorridor[i + 3] - az) * t, r: 4.5 });
      }
    }
    this.landmarkKeepClear.push(...this.aircraftDiscs);
    this.placeMerchStore();
    this.group.add(buildEdgePlazaProps(this.edgePlazas, this.physics, this.palmWind));
    this.group.add(
      buildStreetFurniture({
        roads: this.map.roads,
        junctions: this.junctions,
        play: PLAY,
        physics: this.physics,
        isFree: (x, z, r) => this.isFree(x, z, r) && !this.onAirside(x, z),
        onCarriageway: (x, z) => this.onCarriageway(x, z),
        keepClear: this.sixtArea,
        keepClearZones: this.landmarkKeepClear,
      })
    );
    report(0.9, 'Planting palm trees');
    await yieldToBrowser();
    this.buildTrees();
    this.horizon = buildMallorcaHorizon();
    this.group.add(this.horizon);
    this.buildPhysicsBounds();
    if (!perfOff('freeze')) this.freezeStatic(new Set());
    report(0.95, 'Drawing the map');
    await yieldToBrowser();
    this.minimap = this.buildMinimap();
    report(1, 'Airport ready');
  }

  private freezeStatic(animated: Set<THREE.Object3D>): void {
    this.group.updateMatrixWorld(true);
    const live = new Set<THREE.Object3D>(animated);
    if (this.horizon) live.add(this.horizon);
    const fullyStatic = new Set<THREE.Object3D>();
    const freeze = (o: THREE.Object3D): boolean => {
      if (live.has(o)) return false;
      o.matrixAutoUpdate = false;
      o.matrixWorldAutoUpdate = false;
      let all = true;
      for (const c of o.children) if (!freeze(c)) all = false;
      if (all) fullyStatic.add(o);
      return all;
    };
    for (const c of this.group.children) freeze(c);
    if (perfOff('skip')) return;
    const mark = (o: THREE.Object3D) => {
      if (fullyStatic.has(o)) markStaticSubtree(o);
      else if (!live.has(o)) for (const c of o.children) mark(c);
    };
    for (const c of this.group.children) mark(c);
  }

  private onCarriageway(x: number, z: number, pad = 0.3): boolean {
    const rd = this.roadAt(x, z, 14);
    return !!rd && rd.road.c <= 3 && rd.dist < rd.road.w / 2 + pad;
  }

  /** On an apron / taxiway: no street lamps, benches or trees out there */
  private onAirside(x: number, z: number): boolean {
    for (const a of this.map.aero.aprons) if (inPoly(x, z, a.o)) return true;
    return false;
  }

  /* ================================================================ ground, roads */

  private buildGround(): void {
    const map = this.map;
    const stdMat = (tex: THREE.Texture, extra: THREE.MeshStandardMaterialParameters = {}) =>
      new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 0.95, metalness: 0, depthWrite: false, ...extra });

    // pale limestone paving (Mallorcan "pedra de Santanyí")
    const paveTex = canvasTexture(512, (ctx, s) => {
      speckle(ctx, s, '#e6ddcd', 28, 7000, 1.8);
      ctx.strokeStyle = 'rgba(120,104,84,0.22)';
      ctx.lineWidth = 1.5;
      const n = 6;
      const st = s / n;
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const off = r % 2 ? st / 2 : 0;
          ctx.strokeRect(c * st + off - st, r * st, st, st);
          ctx.strokeRect(c * st + off, r * st, st, st);
        }
      }
    });
    const asphaltTex = canvasTexture(512, (ctx, s) => speckle(ctx, s, '#33353a', 34, 18000, 1.2));
    // sun-dried Mediterranean grass with dusty patches
    const grassTex = canvasTexture(256, (ctx, s) => {
      const rnd = speckle(ctx, s, '#7f9f4f', 90, 8000, 2.8);
      for (let i = 0; i < 2400; i++) {
        ctx.fillStyle = `rgba(${110 + rnd() * 70},${130 + rnd() * 50},${50 + rnd() * 30},0.32)`;
        ctx.fillRect(rnd() * s, rnd() * s, 1.5, 3);
      }
      for (let i = 0; i < 40; i++) {
        ctx.fillStyle = `rgba(196,170,120,${0.12 + rnd() * 0.14})`;
        ctx.beginPath();
        ctx.arc(rnd() * s, rnd() * s, 4 + rnd() * 14, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // 1 – base ground: dry red Mallorcan earth with paving near the terminal
    const size = 6000;
    const base = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshStandardMaterial({ map: paveTex, color: 0xf2ebdf, roughness: 0.88, depthWrite: false })
    );
    base.geometry.rotateX(-Math.PI / 2);
    const buv = base.geometry.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < buv.count; i++) buv.setXY(i, (buv.getX(i) * size) / 6, (buv.getY(i) * size) / 6);
    base.renderOrder = 1;
    base.receiveShadow = true;
    base.frustumCulled = false;
    this.group.add(base);

    // 2 – lawns, pine groves, sports grounds and the dry garrigue / fields round the airfield
    const green = new Flat(7);
    const gcol = [null, new THREE.Color('#ffffff'), new THREE.Color('#a6d38f'), new THREE.Color('#f0e3b0'), new THREE.Color('#e9d9a0')];
    for (const g of map.green) {
      if (Math.abs(ringArea(g.o)) < 45) continue;
      green.poly(g.o, g.hs, gcol[g.k ?? 1] ?? gcol[1]!);
    }
    this.group.add(green.mesh(stdMat(grassTex), 2, 0.002));

    // 3 – water (ponds, retention basins)
    const water = new Flat(30);
    const wcol = new THREE.Color('#ffffff');
    for (const w of map.water) {
      water.poly(w.o, w.hs, wcol);
      this.waterPolys.push(w);
    }
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x2bc6d4,
      emissive: 0x0b586a,
      emissiveIntensity: 0.35,
      roughness: 0.08,
      metalness: 0.42,
      depthWrite: false,
      vertexColors: true,
    });
    this.group.add(water.mesh(waterMat, 3, 0.003));

    // 4 – pavements and kerbs
    const pave = new Flat(6);
    const cPath = new THREE.Color('#e9dcc6');
    const cSlab = new THREE.Color('#f1ebe0');
    const cKerb = new THREE.Color('#d6cfc4');
    for (const r of map.roads) if (r.c === 4) pave.ribbon(r.p, r.w, cPath, 0, false);
    for (const a of map.areas) pave.poly(a.o, a.hs, cSlab);
    for (const r of map.roads) if (r.c === 3) pave.ribbon(r.p, r.w, cSlab);
    const drawn = blendCarriagewaySplits(map.roads);
    for (const r of drawn) {
      if (r.c === 1 || r.c === 2) pave.ribbon(r.p, r.w + 0.55, cKerb);
    }
    this.group.add(pave.mesh(stdMat(paveTex, { roughness: 0.88 }), 4, 0.006));

    // 5 – asphalt
    const asph = new Flat(9);
    const cAsphalt = new THREE.Color('#ffffff');
    for (const cls of [1, 2]) {
      for (const r of drawn) if (r.c === cls) asph.ribbon(r.p, r.w, cAsphalt);
    }
    for (const p of this.edgePlazas) if (p.asphaltFlare) asph.poly(p.asphaltFlare, undefined, cAsphalt);
    this.group.add(asph.mesh(stdMat(asphaltTex, { roughness: 0.68, metalness: 0.05 }), 5, 0.012));

    // 5b – road-end promenades and kerbs at the border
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

    this.junctions = findJunctions(map.roads);
    const excludeMarkings = (x: number, z: number): boolean => {
      if (inBox(x, z, PLAY, -30)) return false;
      for (let i = 0; i < this.edgePlazas.length; i++) if (inBox(x, z, this.edgePlazas[i].excludeBox, 0.8)) return true;
      for (let i = 0; i < this.edgeAprons.length; i++) if (inBox(x, z, this.edgeAprons[i].box, 0.6)) return true;
      for (let i = 0; i < this.edgeBuildingBoxes.length; i++) if (inBox(x, z, this.edgeBuildingBoxes[i], 0.5)) return true;
      return false;
    };
    this.group.add(buildMarkings(drawn, map.rails, this.junctions, PLAY, { x: SIXT_NEAR.x, z: SIXT_NEAR.z, r: 70 }, excludeMarkings));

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
    const colVerts: number[] = [];
    const colIdx: number[] = [];
    const addWall = (x1: number, z1: number, x2: number, z2: number, y0: number, y1: number) => {
      const b = colVerts.length / 3;
      colVerts.push(x1, y0, z1, x2, y0, z2, x2, y1, z2, x1, y1, z1);
      colIdx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };

    const collideBox = expandBox(PLAY, 32);
    for (const b of this.buildings) {
      if (++index % 64 === 0 && performance.now() - sliceStart > 12) {
        onProgress(index / this.buildings.length);
        await yieldToBrowser();
        sliceStart = performance.now();
      }
      if (TOWER_IDS.has(b.i)) continue;
      const outline = b.o;
      const ring = b.ro ?? b.o;
      const sA = Math.sign(ringArea(ring)) || 1;
      const isCanopy = b.k === 'roof';
      const [ocx, ocz] = ringCentroid(outline);
      const playable = inBox(ocx, ocz, collideBox);
      if (isCanopy && inBox(ocx, ocz, this.view)) this.canopies.push({ ring, h: Math.max(2.5, b.mh ?? b.h - 0.5) });

      if (!b.p && !isCanopy && !b.mh && playable) {
        let bMinX = Infinity, bMaxX = -Infinity, bMinZ = Infinity, bMaxZ = -Infinity;
        for (let i = 0, n = outline.length; i < n; i += 2) {
          const j = (i + 2) % n;
          const x1 = outline[i], z1 = outline[i + 1];
          if (x1 < bMinX) bMinX = x1;
          if (x1 > bMaxX) bMaxX = x1;
          if (z1 < bMinZ) bMinZ = z1;
          if (z1 > bMaxZ) bMaxZ = z1;
          const id = this.segs.length / 4;
          this.segs.push(x1, z1, outline[j], outline[j + 1]);
          gridInsert(this.segGrid, this.CELL, x1, z1, outline[j], outline[j + 1], id, 0.5);
          addWall(x1, z1, outline[j], outline[j + 1], -1, Math.min(b.h, COLLISION_WALL_HEIGHT));
        }
        for (let gx = Math.floor(bMinX / this.BCELL); gx <= Math.floor(bMaxX / this.BCELL); gx++) {
          for (let gz = Math.floor(bMinZ / this.BCELL); gz <= Math.floor(bMaxZ / this.BCELL); gz++) {
            const bk = gx * 100003 + gz;
            let list = this.bldgGrid.get(bk);
            if (!list) this.bldgGrid.set(bk, (list = []));
            list.push(outline);
          }
        }
      }
      const [cx, cz] = ringCentroid(ring);
      if (b.n && playable) this.landmarks.push({ n: prettyName(b.n), x: cx, z: cz });
      if (b.i === MAIN_TERMINAL_ID) this.terminalRing = ring;
      if (b.x) continue;

      const g = chunkFor(cx, cz);
      if (inBox(cx, cz, PLAY, 120)) playableChunks.add(g);
      const rnd = hash(b.i);
      const rnd2 = hash(b.i + 7919);
      const area = Math.abs(ringArea(ring));
      const base = b.mh || 0;
      const h = Math.max(base + 0.4, b.h);
      const isTerminal = b.t === 'a';
      const isGarage = b.t === 'p' || b.i === PARKING_GARAGE_ID;
      const isHangar = b.t === 'h' || (area > 1800 && !isTerminal && !isGarage && h >= 9);

      let wall = parseColor(b.c, null);
      if (!wall) wall = WALLS[Math.floor(rnd * WALLS.length)];
      else if (!isTerminal && !isGarage) wall = wall.clone().lerp(WALLS[Math.floor(rnd * WALLS.length)], 0.3);
      if (isHangar && !b.c) wall = new THREE.Color(rnd < 0.5 ? '#dfe3e6' : '#cfd6dc');
      if (isCanopy) wall = new THREE.Color('#e4e7ea');
      let shape = b.rs || 'flat';
      const hasHoles = !!(b.hs && b.hs.length);
      const special = ['dome', 'onion', 'cone', 'pyramidal', 'round'].includes(shape) && !hasHoles;
      if (shape !== 'flat' && !special) shape = 'pitched';
      if (isCanopy || isTerminal || isGarage || h - base < 4.5 || (b.t === 'm' && !special)) shape = 'flat';

      let rh = 0;
      const inR = (2 * area) / (ringPerimeter(ring) || 1);
      if (shape === 'pitched') rh = Math.min(b.rh ?? 2.6, (h - base) * 0.35, inR * 0.5);
      else if (special) rh = Math.min(b.rh ?? Math.sqrt(area) * 0.5, (h - base) * 0.7);
      if (rh < 0.6 && shape === 'pitched') shape = 'flat';
      const top = h - (shape === 'flat' ? 0 : rh);
      let roof = parseColor(b.rc, null);
      if (!roof) {
        roof = shape === 'flat' ? (isHangar ? ROOF_INDUSTRIAL : ROOF_FLAT) : ROOFS[Math.floor(rnd2 * ROOFS.length)];
      }

      const wallH = top - base;
      let kind = 1;
      let floorsN = Math.max(1, Math.round(wallH / 3.3));
      if (isCanopy || wallH < 2.6 || area < 14) kind = 0;
      else if (isTerminal) {
        kind = FACADE.terminal;
        floorsN = Math.max(1, Math.round(wallH / 6.5));
      } else if (isGarage) {
        kind = FACADE.parking;
        floorsN = Math.max(1, Math.round(wallH / 3.0));
      } else if (isHangar) {
        kind = FACADE.hangar;
        floorsN = 1;
      } else if (b.t === 'm') kind = 0;
      else if (!base && wallH < 11 && rnd2 > 0.3) kind = FACADE.villa;
      else if (!base && wallH >= 8.5 && rnd2 > 0.4) kind = 2;
      const seed = rnd * 100;
      const bayW = kind === FACADE.terminal ? 6 : kind === FACADE.parking ? 7.5 : kind === FACADE.hangar ? 12 : kind === FACADE.villa ? 3.6 : 3.1;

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
          const bays = len < 2.2 ? 0 : Math.max(1, Math.round(len / bayW));
          const flip = outSign < 0;
          const A = [x1, base, z1, 0, 0];
          const B = [x2, base, z2, bays, 0];
          const C = [x2, top, z2, bays, floorsN];
          const D = [x1, top, z1, 0, floorsN];
          const order = flip ? [A, B, C, A, C, D] : [A, C, B, A, D, C];
          for (const p of order) g.v(p[0], p[1], p[2], nx, 0, nz, wall!, p[3], p[4], seed, kind);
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

      // roof
      if (special) {
        let prof: number[][];
        if (shape === 'pyramidal' || shape === 'cone') prof = [[1, 0], [0, 1]];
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
        } else if (!isCanopy && h - base > 5 && area > 30) {
          // flat roofs: a low parapet so terraces and the terminal roof read as such
          const pin = insetRing(ring, Math.min(0.45, inR * 0.2), sA > 0 ? 1 : -1);
          if (pin && Math.sign(ringArea(pin)) === sA) {
            const par = isTerminal || isGarage ? 1.1 : 0.7;
            const pc = wall.clone().multiplyScalar(0.97);
            for (let i = 0, n = ring.length; i < n; i += 2) {
              const j = (i + 2) % n;
              // outer wall continues up; inner face of the parapet
              const ex = ring[j] - ring[i];
              const ez = ring[j + 1] - ring[i + 1];
              const el = Math.hypot(ex, ez) || 1;
              const nx = (ez / el) * sA;
              const nz = (-ex / el) * sA;
              g.tri(ring[i], top, ring[i + 1], ring[j], top, ring[j + 1], ring[j], top + par, ring[j + 1], pc, nx, 0, nz);
              g.tri(ring[i], top, ring[i + 1], ring[j], top + par, ring[j + 1], ring[i], top + par, ring[i + 1], pc, nx, 0, nz);
              g.tri(pin[i], top, pin[i + 1], pin[j], top + par, pin[j + 1], pin[j], top, pin[j + 1], pc, -nx, 0, -nz);
              g.tri(pin[i], top, pin[i + 1], pin[i], top + par, pin[i + 1], pin[j], top + par, pin[j + 1], pc, -nx, 0, -nz);
              g.tri(ring[i], top + par, ring[i + 1], ring[j], top + par, ring[j + 1], pin[j], top + par, pin[j + 1], pc, 0, 1, 0);
              g.tri(ring[i], top + par, ring[i + 1], pin[j], top + par, pin[j + 1], pin[i], top + par, pin[i + 1], pc, 0, 1, 0);
            }
          }
        }
        const { all, tris } = triangulate(capOuter, capHoles);
        const capCol = shape === 'flat' ? roof : roof.clone().multiplyScalar(0.92);
        for (const t of tris) {
          g.tri(all[t[0]].x, capY, all[t[0]].y, all[t[1]].x, capY, all[t[1]].y, all[t[2]].x, capY, all[t[2]].y, capCol, 0, 1, 0);
        }
      }
    }

    const mat = createAirportBuildingMaterial();
    for (const g of chunks.values()) {
      if (!g.n) continue;
      const m = new THREE.Mesh(g.build(), mat);
      m.castShadow = playableChunks.has(g);
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.userData.isBuilding = true;
      this.group.add(m);
    }
    if (colIdx.length) this.physics.addStaticTrimesh(new Float32Array(colVerts), new Uint32Array(colIdx));
  }

  /** Glass merch pavilion on the SIXT station's road, close to the station and marked on the minimap */
  private placeMerchStore(): void {
    this.merchStore = findMerchStoreSpot({
      roads: this.map.roads,
      station: this.playerSpawn,
      mainStreet: this.sixtRoad?.road.n,
      inPlay: (x, z) => inBox(x, z, PLAY, -25),
      isFree: (x, z, r) => this.isFree(x, z, r) && !this.onAirside(x, z),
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

  /* ================================================================ SIXT station */

  /**
   * The fleet parks along the departures road in front of the terminal: the first cars in the
   * kerb lane next to the SIXT pop-up stand, the rest further up the other kerb (staggered, so
   * one lane always stays open), the stand on the pavement beside them.
   */
  private placeSixtStation(): void {
    const road = this.findDriveRoadNear(SIXT_NEAR.x, SIXT_NEAR.z);
    if (!road) {
      this.playerSpawn = { x: SIXT_NEAR.x, z: SIXT_NEAR.z, yaw: 0 };
      this.vehicleSpawns = Array.from({ length: this.vehicleCount }, (_, i) => ({ x: SIXT_NEAR.x + i * 6, z: SIXT_NEAR.z + 6, yaw: 0 }));
      return;
    }
    const chain = this.chainForward(road.road);
    const pts = chain.path;
    const { s0, w } = road;
    this.sixtRoad = { road: road.road, pts, segW: chain.segW, s0, w };
    const heading = (s: number) => samplePolyline(pts, s);
    const c = heading(s0);
    const spacing = 6.4;
    const kerbOffset = w / 2 - 1.35;

    // stand side: whichever pavement has room (not on the next road, not inside a building)
    let side: 1 | -1 = -1;
    let standOffset = w / 2 + 3.4;
    let found = false;
    for (const sd of [-1, 1] as Array<1 | -1>) {
      for (const off of [w / 2 + 3.4, w / 2 + 4.2, w / 2 + 2.8]) {
        const sx = c.x + -c.dz * sd * off;
        const sz = c.z + c.dx * sd * off;
        if (!this.isFree(sx, sz, 2.6)) continue;
        let clearOfRoads = true;
        for (const [ox, oz] of [[0, 0], [2.4, 0], [-2.4, 0], [0, 2.4], [0, -2.4]]) {
          const rd = this.roadAt(sx + ox, sz + oz, 14);
          if (rd && rd.road !== road.road && rd.dist < rd.road.w / 2 + 0.6) clearOfRoads = false;
        }
        if (!clearOfRoads) continue;
        side = sd;
        standOffset = off;
        found = true;
        break;
      }
      if (found) break;
    }

    const nStand = Math.min(this.vehicleCount, Math.max(6, Math.ceil(this.vehicleCount / 2)));
    const nOther = this.vehicleCount - nStand;
    this.vehicleSpawns = [];
    // stand-side row ends at the stand, the other row continues up the road from there
    const row = (count: number, rowSide: 1 | -1, sStart: number) => {
      for (let i = 0; i < count; i++) {
        const p = heading(sStart + i * spacing);
        const rx = -p.dz * rowSide;
        const rz = p.dx * rowSide;
        // kerb-side cars face the drive direction
        const yaw = Math.atan2(p.dx, p.dz);
        this.vehicleSpawns.push({ x: p.x + rx * kerbOffset, z: p.z + rz * kerbOffset, yaw });
      }
    };
    const standS = s0;
    row(nStand, side, standS - ((nStand - 1) / 2) * spacing);
    row(nOther, (-side) as 1 | -1, standS + ((nStand - 1) / 2) * spacing + spacing * 1.5);

    const rx = -c.dz * side;
    const rz = c.dx * side;
    const standX = c.x + rx * standOffset;
    const standZ = c.z + rz * standOffset;
    this.sixtStandSpot = { x: standX, z: standZ, r: 3.4 };
    const facing = Math.atan2(-rx, -rz);
    this.sixtPopup = buildSixtStandPopup(this.physics, {
      x: standX,
      z: standZ,
      yaw: facing,
      along: { x: c.dx, z: c.dz },
      bays: this.vehicleSpawns,
    });
    if (!perfOff('popup')) ParkedCarBatch.bakeStatic(this.sixtPopup, new Set());
    this.sixtPopup.traverse((o) => {
      if (o instanceof THREE.Mesh) o.userData.isSixtPopup = true;
    });
    this.group.add(this.sixtPopup);

    // player starts on the pavement behind the stand, looking at it and the row of cars
    const spawnOff = w / 2 + 1.6;
    const back = 10;
    this.playerSpawn = {
      x: c.x + rx * spawnOff - c.dx * back,
      z: c.z + rz * spawnOff - c.dz * back,
      yaw: Math.atan2(c.dx * 0.8 - rx * 0.6, c.dz * 0.8 - rz * 0.6),
    };
    this.sixtArea = { x: c.x + rx * (w / 4), z: c.z + rz * (w / 4), r: 30 };
  }

  /** Main road (class 2) closest to (nx, nz), oriented in its drive direction */
  private findDriveRoadNear(nx: number, nz: number): { road: MunichRoad; pts: Ring; s0: number; w: number } | null {
    let best: { road: MunichRoad; pts: Ring; s0: number; w: number } | null = null;
    let bd = 60;
    for (const r of this.map.roads) {
      if (r.c !== 2) continue;
      let acc = 0;
      for (let i = 0; i < r.p.length - 2; i += 2) {
        const x1 = r.p[i];
        const z1 = r.p[i + 1];
        const dx = r.p[i + 2] - x1;
        const dz = r.p[i + 3] - z1;
        const l2 = dx * dx + dz * dz;
        const len = Math.sqrt(l2);
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((nx - x1) * dx + (nz - z1) * dz) / l2)) : 0;
        const d = Math.hypot(nx - (x1 + dx * t), nz - (z1 + dz * t));
        if (d < bd) {
          bd = d;
          best = { road: r, pts: r.p, s0: acc + len * t, w: r.w };
        }
        acc += len;
      }
    }
    if (!best) return null;
    // the stand-side row reaches back half its length from the stand
    const half = (Math.ceil(this.vehicleCount / 2) * 6.4) / 2 + 3;
    best.s0 = Math.max(best.s0, half);
    return best;
  }

  /**
   * The road onwards from `start` in its drive direction, always taking the straightest
   * continuation, until it leaves the playable area.
   */
  private chainForward(start: MunichRoad): { path: Ring; segW: number[] } {
    const roads = this.map.roads.filter((r) => r.c === 2);
    const key = (x: number, z: number) => `${Math.round(x * 10)},${Math.round(z * 10)}`;
    const starts = new Map<string, Array<{ r: MunichRoad; rev: boolean }>>();
    for (const r of roads) {
      const n = r.p.length;
      const push = (k: string, rev: boolean) => {
        let l = starts.get(k);
        if (!l) starts.set(k, (l = []));
        l.push({ r, rev });
      };
      push(key(r.p[0], r.p[1]), false);
      if (!r.o) push(key(r.p[n - 2], r.p[n - 1]), true);
    }
    let path = start.p.slice();
    let segW: number[] = new Array(path.length / 2 - 1).fill(start.w);
    const used = new Set<MunichRoad>([start]);
    for (let guard = 0; guard < 60; guard++) {
      const n = path.length;
      const ex = path[n - 2];
      const ez = path[n - 1];
      if (!inBox(ex, ez, PLAY, -6)) break;
      const hx = ex - path[n - 4];
      const hz = ez - path[n - 3];
      const hl = Math.hypot(hx, hz) || 1;
      let best: { r: MunichRoad; pts: Ring } | null = null;
      let bd = 0.35;
      for (const cand of starts.get(key(ex, ez)) ?? []) {
        if (used.has(cand.r)) continue;
        const pts = cand.rev ? reversePolyline(cand.r.p) : cand.r.p;
        const dx = pts[2] - pts[0];
        const dz = pts[3] - pts[1];
        const dot = (hx * dx + hz * dz) / (hl * (Math.hypot(dx, dz) || 1));
        if (dot > bd) {
          bd = dot;
          best = { r: cand.r, pts };
        }
      }
      if (!best) break;
      used.add(best.r);
      path = path.concat(best.pts.slice(2));
      segW = segW.concat(new Array(best.pts.length / 2 - 1).fill(best.r.w));
    }
    return { path, segW };
  }

  /* ================================================================ upgrade run */

  /**
   * The Item Drive leaves the SIXT station along the departures road, swings round the north end
   * of the forecourt onto the airport exit road and runs south-west towards the Ma-19, finishing in
   * the arch of the Porta de Mallorca; the turnaround rondell at the map edge beyond the gate hosts
   * the finale donuts.
   */
  private buildUpsellRunPath(): UpsellRunPath | null {
    if (!this.sixtRoad) return null;
    const path = this.sixtRoad.pts;
    const segW = this.sixtRoad.segW;
    // where the run leaves the playable area (14 m inside the border)
    const total = polylineLength(path);
    let sEdge = total;
    for (let sv = this.sixtRoad.s0 + 50; sv < total; sv += 2) {
      const p = samplePolyline(path, sv);
      if (!inBox(p.x, p.z, PLAY, -14)) {
        sEdge = sv;
        break;
      }
    }
    const sStation = this.sixtRoad.s0;
    const sStart = sStation + ((Math.ceil(this.vehicleCount / 2) * 6.4) / 2 + 30);
    // the gate stands on a straight stretch about 100 m before the map edge
    // the gate stands on a straight stretch; 55 m beyond it a roundabout with a planted island
    // (the finale drifts donuts round it)
    const curvature = (s: number) => {
      const a = samplePolyline(path, s - 14);
      const b = samplePolyline(path, s + 70);
      return 1 - (a.dx * b.dx + a.dz * b.dz);
    };
    let sGate = sEdge - 105;
    let bestScore = Infinity;
    for (let sv = sEdge - 140; sv <= sEdge - 90; sv += 2) {
      const score = curvature(sv) * 1000 + Math.abs(sv - (sEdge - 105)) * 0.01;
      if (score < bestScore) {
        bestScore = score;
        sGate = sv;
      }
    }
    {
      const g0 = samplePolyline(path, sGate);
      this.roundabout = { x: g0.x + g0.dx * 55, z: g0.z + g0.dz * 55, island: 4.2, clear: 10.6 };
    }
    if (sGate - sStart < 260) return null;
    const g = samplePolyline(path, sGate);
    let gateW = 7.4;
    {
      let acc = 0;
      for (let i = 0; i < path.length - 2; i += 2) {
        const len = Math.hypot(path[i + 2] - path[i], path[i + 3] - path[i + 1]);
        if (acc + len >= sGate) {
          gateW = segW[i / 2] ?? gateW;
          break;
        }
        acc += len;
      }
    }
    this.gate = {
      x: g.x,
      z: g.z,
      yaw: Math.atan2(-g.dx, -g.dz),
      archWidth: Math.max(9.6, gateW + 2.2),
      archHeight: 7.3,
      depth: 7,
    };

    const from = Math.max(0, sStart - 8);
    const to = sGate + 16;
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
    widths.push(gateW);
    // keep lamps / palms off the last stretch through the gate
    const corridor: number[] = [];
    for (let s = sGate - 40; s <= to; s += 6) {
      const p = samplePolyline(path, s);
      corridor.push(p.x, p.z);
    }
    this.upsellCorridor = corridor;
    const st = samplePolyline(path, sStart);
    this.landmarkKeepClear.push({ x: st.x, z: st.z, r: 10 });

    // drive-off cutscene: up the departures road from the stand, in the right-hand lane
    const route: Array<{ x: number; z: number }> = [];
    for (let s = sStation; s <= Math.min(sStation + 380, sGate - 20); s += 8) {
      const p = samplePolyline(path, s);
      route.push({ x: p.x + -p.dz * 1.8, z: p.z + p.dx * 1.8 });
    }
    this.driveOffRoute = route;

    return {
      pts: out,
      width: Math.min(...widths),
      widths,
      name: RUN_NAME,
      finishGateName: 'Porta de Mallorca',
      itemDriveStart: { x: st.x, z: st.z },
      finishGate: { x: this.gate.x, z: this.gate.z, yaw: this.gate.yaw, depth: this.gate.depth, width: this.gate.archWidth, height: this.gate.archHeight },
    };
  }

  /* ================================================================ airport set pieces */

  private buildAirside(): void {
    const collide = expandBox(PLAY, 10);
    const bridgeEnds: Array<[number, number]> = this.map.aero.bridges.map((b) => [b[b.length - 2], b[b.length - 1]]);
    const nearTerminal = (x: number, z: number) => {
      let d = Infinity;
      for (const [bx, bz] of bridgeEnds) d = Math.min(d, Math.hypot(bx - x, bz - z));
      for (const b of this.buildings) {
        if (b.t !== 'a') continue;
        for (let i = 0; i < b.o.length; i += 2) d = Math.min(d, Math.hypot(b.o[i] - x, b.o[i + 1] - z) + 10);
      }
      return d;
    };
    const spots = airlinerSpots(this.map.aero.stands, this.view, nearTerminal).filter((s) => {
      // never on a road or in a building in the playable area
      if (!inBox(s.x, s.z, PLAY, 20)) return true;
      // contact stands put the nose right at the pier: check the fuselage behind the wings only
      for (const t of [-12, -4]) {
        const x = s.x + s.dx * t * s.scale;
        const z = s.z + s.dz * t * s.scale;
        if (!this.isFree(x, z, 2)) return false;
        if (this.onCarriageway(x, z, -1)) return false;
      }
      return true;
    });
    for (const s of spots) if (inBox(s.x, s.z, PLAY, 30)) this.aircraftDiscs.push({ x: s.x, z: s.z, r: 20 });
    this.group.add(buildAirliners(spots, this.physics, collide));
    this.group.add(buildJetBridges(this.map.aero.bridges, this.view, this.physics, collide));
  }

  private buildLandmarks(): void {
    // control tower on its OSM footprint
    const tower = this.buildings.find((b) => b.i === TOWER_PART_ID) ?? this.map.buildings.find((b) => b.i === TOWER_PART_ID);
    const [tx, tz] = tower ? ringCentroid(tower.o) : [316, -192];
    this.group.add(buildControlTower(tx, tz, this.physics, inBox(tx, tz, PLAY, 20)));
    this.landmarks.push({ n: 'Torre de Control', x: tx, z: tz, featured: true });
    this.landmarkKeepClear.push({ x: tx, z: tz, r: 12 });

    // terminal forecourt facade: the longest wall facing the SIXT station
    if (this.terminalRing) {
      const ring = this.terminalRing;
      const sA = Math.sign(ringArea(ring)) || 1;
      let best: { x: number; z: number; nx: number; nz: number; len: number; score: number } | null = null;
      for (let i = 0, n = ring.length; i < n; i += 2) {
        const j = (i + 2) % n;
        const dx = ring[j] - ring[i];
        const dz = ring[j + 1] - ring[i + 1];
        const len = Math.hypot(dx, dz);
        if (len < 30) continue;
        const nx = (dz / len) * sA;
        const nz = (-dx / len) * sA;
        const mx = (ring[i] + ring[j]) / 2;
        const mz = (ring[i + 1] + ring[j + 1]) / 2;
        const toS = Math.hypot(SIXT_NEAR.x - mx, SIXT_NEAR.z - mz) || 1;
        const facing = ((SIXT_NEAR.x - mx) * nx + (SIXT_NEAR.z - mz) * nz) / toS;
        if (facing < 0.5) continue;
        // the forecourt wall: long, and as close to the station as possible
        const score = toS - Math.min(len, 120) * 0.6;
        if (!best || score < best.score) best = { x: mx, z: mz, nx, nz, len, score };
      }
      if (best) {
        this.group.add(buildTerminalDressing({ ...best, h: 24 }));
        this.landmarks.push({ n: 'Aeroport de Palma · Terminal', x: best.x + best.nx * 10, z: best.z + best.nz * 10, featured: true });
      }
    }

    // finish gate on the exit road
    if (this.gate) {
      const porta = buildPortaMallorca(this.gate, this.physics);
      this.group.add(porta.group);
      this.landmarkKeepClear.push(...porta.keepClear);
      this.landmarks.push({ n: 'Porta de Mallorca', x: this.gate.x, z: this.gate.z, featured: true });
    }
    if (this.roundabout) {
      const ra = this.roundabout;
      this.group.add(buildRoundabout(ra.x, ra.z, ra.island, ra.clear + 4.5, this.physics));
      this.landmarkKeepClear.push({ x: ra.x, z: ra.z, r: ra.clear + 8 });
      this.landmarks.push({ n: 'Rotonda de Son Sant Joan', x: ra.x, z: ra.z, featured: true });
    }

    // the "MALLORCA" letters: on open paving near the station, facing the road
    if (this.sixtRoad) {
      const { pts, s0, w } = this.sixtRoad;
      outer: for (const ds of [-70, -55, -85, -40, -100]) {
        const p = samplePolyline(pts, s0 + ds);
        for (const sd of [1, -1]) {
          for (const off of [w / 2 + 9, w / 2 + 12, w / 2 + 15]) {
            const x = p.x + -p.dz * sd * off;
            const z = p.z + p.dx * sd * off;
            let ok = true;
            for (const t of [-8, -4, 0, 4, 8]) {
              const qx = x + p.dx * t;
              const qz = z + p.dz * t;
              if (!this.isFree(qx, qz, 2.2) || this.onCarriageway(qx, qz, 1.5) || this.onAirside(qx, qz)) ok = false;
              if (this.sixtStandSpot && Math.hypot(qx - this.sixtStandSpot.x, qz - this.sixtStandSpot.z) < 8) ok = false;
            }
            for (const v of this.vehicleSpawns) if (Math.hypot(v.x - x, v.z - z) < 12) ok = false;
            if (!ok) continue;
            // letters read from the road
            const yaw = Math.atan2(sd * p.dz, -sd * p.dx);
            this.group.add(buildMallorcaLetters(x, z, yaw, this.physics));
            this.landmarkKeepClear.push({ x, z, r: 11 });
            this.landmarks.push({ n: 'MALLORCA', x, z, featured: true });
            break outer;
          }
        }
      }
    }
  }

  private buildCarParks(): void {
    const keep = [...this.landmarkKeepClear];
    if (this.sixtArea) keep.push(this.sixtArea);
    for (const v of this.vehicleSpawns) keep.push({ x: v.x, z: v.z, r: 4 });
    const lots = buildParkingLots({
      lots: this.map.lots,
      view: this.view,
      collide: expandBox(PLAY, 10),
      physics: this.physics,
      isFree: (x, z, r) => this.isFree(x, z, r),
      onCarriageway: (x, z) => this.onCarriageway(x, z, 0.8),
      keepClear: keep,
    });
    this.group.add(lots.group);
    for (const l of this.map.lots) this.lotRings.push(l.o);
    if (this.canopies.length) this.group.add(buildCanopyPosts(this.canopies, this.physics, expandBox(PLAY, 10)));
  }

  /* ================================================================ palms + trees */

  private buildTrees(): void {
    const palmRaw: Array<[number, number]> = [];
    const treeRaw: Array<[number, number]> = [];
    const blvdPalms = collectBoulevardPalms(
      this.map.roads,
      PLAY,
      (x, z, r) => this.isFree(x, z, r) && !this.onAirside(x, z),
      (x, z) => {
        const rd = this.roadAt(x, z, 14);
        return !!rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 + 0.45;
      }
    );
    for (const p of blvdPalms) palmRaw.push(p);
    // OSM trees: palms along the forecourt and roads, pines and olives elsewhere
    const t = this.map.trees;
    for (let i = 0; i < t.length; i += 2) {
      const x = t[i];
      const z = t[i + 1];
      const rd = this.roadAt(x, z, 18);
      const alongStreet = Boolean(rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 + 9);
      const r = hash(i * 17 + 31);
      if (alongStreet && r < 0.85) palmRaw.push([x, z]);
      else if (!alongStreet && r < 0.35) palmRaw.push([x, z]);
      else treeRaw.push([x, z]);
    }
    // car-park lots: rows of shade palms along their long edges
    for (const ring of this.map.lots) {
      if (Math.abs(ringArea(ring.o)) < 900) continue;
      for (let i = 0, n = ring.o.length; i < n; i += 2) {
        const j = (i + 2) % n;
        const len = Math.hypot(ring.o[j] - ring.o[i], ring.o[j + 1] - ring.o[i + 1]);
        if (len < 40) continue;
        const k = Math.floor(len / 14);
        for (let s = 1; s < k; s++) {
          const x = ring.o[i] + ((ring.o[j] - ring.o[i]) * s) / k;
          const z = ring.o[i + 1] + ((ring.o[j + 1] - ring.o[i + 1]) * s) / k;
          if (hash(i * 31 + s * 7) < 0.7) palmRaw.push([x, z]);
        }
      }
    }
    // pine groves & olive orchards in the larger green areas
    let seed = 99;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (const g of this.map.green) {
      if (g.k === 3) continue;
      const a = Math.abs(ringArea(g.o));
      if (a < 900) continue;
      const density = g.k === 2 ? 1 / 220 : g.k === 4 ? 1 / 1600 : 1 / 900;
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
      const n = Math.min(70, Math.floor(a * density));
      for (let k = 0; k < n; k++) {
        const x = x0 + rnd() * (x1 - x0);
        const z = z0 + rnd() * (z1 - z0);
        if (!inBox(x, z, this.view) || !inPoly(x, z, g.o)) continue;
        const rd = this.roadAt(x, z, 14);
        if (rd && rd.dist < rd.road.w / 2 + 2.5) continue;
        if (rnd() < 0.3) palmRaw.push([x, z]);
        else treeRaw.push([x, z]);
      }
    }

    const keepPoint = ([x, z]: [number, number]) => {
      if (!inBox(x, z, this.view)) return false;
      const rd = this.roadAt(x, z, 12);
      if (rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 + 0.35) return false;
      if (inBox(x, z, PLAY, 5) && !this.isFree(x, z, 0.8)) return false;
      if (this.onAirside(x, z)) return false;
      const sa = this.sixtArea;
      if (sa && Math.hypot(x - sa.x, z - sa.z) < sa.r) return false;
      for (const zc of this.landmarkKeepClear) if (Math.hypot(x - zc.x, z - zc.z) < zc.r) return false;
      if (!inBox(x, z, PLAY, -10)) {
        for (let i = 0; i < this.edgeBuildingBoxes.length; i++) if (inBox(x, z, this.edgeBuildingBoxes[i], 1.8)) return false;
      }
      return true;
    };
    // thin out duplicates (lot edges + OSM trees often coincide)
    const thin = (pts: Array<[number, number]>, d: number) => {
      const out: Array<[number, number]> = [];
      const grid = new Map<string, Array<[number, number]>>();
      for (const p of pts) {
        const gx = Math.floor(p[0] / d);
        const gz = Math.floor(p[1] / d);
        let close = false;
        for (let ix = gx - 1; ix <= gx + 1 && !close; ix++) {
          for (let iz = gz - 1; iz <= gz + 1 && !close; iz++) {
            for (const q of grid.get(`${ix},${iz}`) ?? []) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < d) close = true;
          }
        }
        if (close) continue;
        out.push(p);
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k)!.push(p);
      }
      return out;
    };
    const keepPalms = thin(palmRaw.filter(keepPoint), 3.2);
    const keepTrees = thin(treeRaw.filter(keepPoint), 3.5);

    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const v = new THREE.Vector3();

    if (keepPalms.length) {
      const trunkG = createPalmTrunkGeometry();
      const crownG = createPalmCrownGeometry();
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#8f7256', roughness: 0.9, metalness: 0.0 });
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
        const crown = new THREE.Matrix4().compose(v.set(x + tip.x, tip.y, z + tip.z), q, s.setScalar(0.92 + r2 * 0.34));
        const color = new THREE.Color().setHSL(0.25 + r3 * 0.08, 0.5 + r2 * 0.22, 0.28 + r1 * 0.13);
        palmInstances.push({ matrices: [trunk, crown], color });
        if (inBox(x, z, PLAY, 10)) this.physics.addStaticCylinder(x, 2.0, z, 2.0, 0.28 * scaleXZ);
      });
      this.group.add(
        buildChunkedInstances(
          [
            { geometry: trunkG, material: trunkMat, castShadow: true, receiveShadow: false, useInstanceColor: false },
            { geometry: crownG, material: frondMat, castShadow: false, receiveShadow: false, useInstanceColor: true },
          ],
          palmInstances
        )
      );
    }

    // Aleppo pines (flat umbrella crowns) and olive trees (low, silvery)
    if (keepTrees.length) {
      const trunkG = new THREE.CylinderGeometry(0.14, 0.26, 1, 5, 1, true);
      trunkG.translate(0, 0.5, 0);
      const crownG = new THREE.IcosahedronGeometry(1, 0);
      const p = crownG.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const px = p.getX(i);
        const py = p.getY(i);
        const pz = p.getZ(i);
        const k = 1 + 0.12 * Math.sin(px * 4.3 + py * 3.1) * Math.cos(pz * 3.9);
        p.setXYZ(i, px * k, py * k * 0.92, pz * k);
      }
      crownG.computeVertexNormals();
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#6b5444', roughness: 1.0 });
      const crownMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92 });
      const inst: Array<{ matrices: THREE.Matrix4[]; color: THREE.Color }> = [];
      keepTrees.forEach(([x, z], i) => {
        const r1 = hash(i * 19 + 7);
        const r2 = hash(i * 31 + 13);
        const r3 = hash(i * 59 + 5);
        const pine = r3 < 0.55;
        q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, r3 * Math.PI * 2);
        let trunk: THREE.Matrix4;
        let crown: THREE.Matrix4;
        let color: THREE.Color;
        if (pine) {
          const th = 5.5 + r1 * 3.5;
          const cr = 3.2 + r2 * 1.6;
          trunk = new THREE.Matrix4().compose(v.set(x, 0, z), q, s.set(1.1, th + 0.6, 1.1));
          crown = new THREE.Matrix4().compose(v.set(x, th + cr * 0.25, z), q, s.set(cr, cr * 0.42, cr));
          color = new THREE.Color().setHSL(0.27 + r3 * 0.04, 0.35 + r2 * 0.12, 0.24 + r1 * 0.06);
        } else {
          const th = 1.4 + r1 * 0.8;
          const cr = 1.9 + r2 * 1.0;
          trunk = new THREE.Matrix4().compose(v.set(x, 0, z), q, s.set(1.5, th + cr * 0.4, 1.5));
          crown = new THREE.Matrix4().compose(v.set(x, th + cr * 0.62, z), q, s.set(cr, cr * 0.75, cr));
          color = new THREE.Color().setHSL(0.2 + r3 * 0.03, 0.16 + r2 * 0.1, 0.42 + r1 * 0.08);
        }
        inst.push({ matrices: [trunk, crown], color });
        if (inBox(x, z, PLAY, 10)) this.physics.addStaticCylinder(x, 1.5, z, 1.5, 0.3);
      });
      this.group.add(
        buildChunkedInstances(
          [
            { geometry: trunkG, material: trunkMat, castShadow: true, receiveShadow: false, useInstanceColor: false },
            { geometry: crownG, material: crownMat, castShadow: false, receiveShadow: false, useInstanceColor: true },
          ],
          inst
        )
      );
    }
  }

  /* ================================================================ physics bounds */

  private buildPhysicsBounds(): void {
    const cx = (PLAY.minX + PLAY.maxX) / 2;
    const cz = (PLAY.minZ + PLAY.maxZ) / 2;
    const hx = (PLAY.maxX - PLAY.minX) / 2;
    const hz = (PLAY.maxZ - PLAY.minZ) / 2;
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
    const fallback = expandBox(PLAY, 11.5);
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
    const V = expandBox(PLAY, 180);
    const k = 1.0;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil((V.maxX - V.minX) * k);
    canvas.height = Math.ceil((V.maxZ - V.minZ) * k);
    const ctx = canvas.getContext('2d')!;
    const X = (x: number) => (x - V.minX) * k;
    const Z = (z: number) => (z - V.minZ) * k;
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
    for (const g of this.map.green) poly(g.o, g.hs, g.k === 4 ? '#3a4a2c' : '#236647');
    for (const a of this.map.aero.aprons) poly(a.o, a.hs, '#34384a');
    for (const l of this.map.lots) poly(l.o, undefined, '#2b2f40');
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
    for (const r of this.map.aero.runways) line(r.p, r.w * k, '#4a4e60');
    for (const t of this.map.aero.taxiways) line(t.p, Math.max(2, Math.min(t.w, 23) * k), '#3d4152');
    for (const t of this.map.aero.taxiways) line(t.p, 1, '#a88a2a');
    for (const r of this.map.roads) if (r.c === 4) line(r.p, 1, '#3b3e52');
    for (const r of this.map.roads) if (r.c === 3) line(r.p, Math.max(2, r.w * k), '#555b70');
    for (const r of this.map.roads) if (r.c <= 2) line(r.p, Math.max(2.2, r.w * k), r.c === 2 ? '#d4d9e8' : '#8e96ad');
    for (const p of this.edgePlazas) {
      if (p.asphaltFlare) poly(p.asphaltFlare, undefined, '#d4d9e8');
      poly(p.promenadeSlab, undefined, '#3a3f54');
      if (p.rondell) {
        ctx.beginPath();
        ctx.arc(X(p.rondell.x), Z(p.rondell.z), p.rondell.radius * k, 0, Math.PI * 2);
        ctx.fillStyle = '#236647';
        ctx.fill();
      }
    }
    for (const b of this.buildings) if (!b.p && b.k !== 'roof') poly(b.o, b.hs, b.t === 'a' ? '#2c3550' : '#12131c');
    ctx.fillStyle = 'rgba(14, 10, 24, 0.62)';
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.rect(X(PLAY.minX), Z(PLAY.maxZ), (PLAY.maxX - PLAY.minX) * k, -(PLAY.maxZ - PLAY.minZ) * k);
    ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(255, 72, 176, 0.85)';
    ctx.lineWidth = 3;
    ctx.strokeRect(X(PLAY.minX), Z(PLAY.minZ), (PLAY.maxX - PLAY.minX) * k, (PLAY.maxZ - PLAY.minZ) * k);
    // terminal label
    if (this.terminalRing) {
      const [tx, tz] = ringCentroid(this.terminalRing);
      ctx.fillStyle = '#9fb4e0';
      ctx.font = '800 11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('✈ TERMINAL', X(tx), Z(tz));
    }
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
      viewMeters: 300,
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
    if (bList) for (let i = 0; i < bList.length; i++) if (inPoly(x, z, bList[i])) return false;
    return true;
  }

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

  /** Area names for the HUD (the airport's roads have no street names) */
  private district(x: number, z: number): string {
    if (this.onAirside(x, z)) return x > 250 || z < -250 ? 'Plataforma · Apron' : 'Plataforma · Mòdul D';
    if (this.terminalRing && inPoly(x, z, this.terminalRing)) return 'Terminal · Salidas';
    for (const l of this.lotRings) if (inPoly(x, z, l)) return 'Pàrquing · Car Park';
    if (x > -20 && x < 320 && z > -280 && z < 160) return 'Terminal · Llegadas / Salidas';
    if (x > -200 && x <= -20 && z > -140 && z < 240) return 'Pàrquing General';
    if (z > 230 && x < -250) return 'Rent a Car · Son Fangos';
    if (x < -150) return 'Accés Aeroport · Ma-19';
    return 'Son Sant Joan';
  }

  public getTrafficRoads(edgeMargin: number): TrafficRoad[] {
    const out: TrafficRoad[] = [];
    const inside = (x: number, z: number) => inBox(x, z, PLAY, -edgeMargin) && !this.nearGateOrStation(x, z);
    for (const r of this.map.roads) {
      if (r.c < 1 || r.c > 2) continue;
      for (const p of clipRoadLine(r.p, inside)) out.push({ p, w: r.w, l: r.l, o: r.o === 1, c: r.c });
    }
    return out;
  }

  /** patrols stay off the fleet row and out of the gate arch */
  private nearGateOrStation(x: number, z: number): boolean {
    if (this.gate && Math.hypot(x - this.gate.x, z - this.gate.z) < 12) return true;
    if (this.roundabout && Math.hypot(x - this.roundabout.x, z - this.roundabout.z) < this.roundabout.clear + 6) return true;
    return false;
  }

  public getPedestrianData(edgeMargin: number): PedestrianMapInput {
    const bounds = {
      minX: PLAY.minX + edgeMargin,
      maxX: PLAY.maxX - edgeMargin,
      minZ: PLAY.minZ + edgeMargin,
      maxZ: PLAY.maxZ - edgeMargin,
    };
    const inside = (x: number, z: number) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
    const roads: PedestrianRoad[] = [];
    for (const r of this.map.roads) {
      if (r.c < 1 || r.c > 4 || r.b) continue;
      let cur: number[] = [];
      const flush = () => {
        if (cur.length >= 4) roads.push({ p: cur, w: r.w, c: r.c, o: r.o === 1, n: r.n });
        cur = [];
      };
      for (let i = 0; i < r.p.length; i += 2) {
        if (inside(r.p[i], r.p[i + 1]) && !this.onAirside(r.p[i], r.p[i + 1])) cur.push(r.p[i], r.p[i + 1]);
        else flush();
      }
      flush();
    }
    const keepClear: KeepClearDisc[] = [];
    if (this.sixtStandSpot) keepClear.push(this.sixtStandSpot);
    for (const v of this.vehicleSpawns) keepClear.push({ x: v.x, z: v.z, r: 2.5 });
    for (const zc of this.landmarkKeepClear) if (zc.r <= 12) keepClear.push(zc);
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

  public roadPointAhead(x: number, z: number, hx: number, hz: number, dist: number, maxSnap?: number): { x: number; z: number; dx: number; dz: number } | null {
    return this.getRouter().pointAhead(x, z, hx, hz, dist, maxSnap);
  }

  private getRouter(): RoadRouter {
    if (!this.router) {
      const lines: number[][] = [];
      const inside = (x: number, z: number) => inBox(x, z, PLAY, -3);
      for (const r of this.map.roads) {
        if (r.c > 2) continue;
        let cur: number[] = [];
        for (let i = 0; i < r.p.length; i += 2) {
          if (inside(r.p[i], r.p[i + 1])) cur.push(r.p[i], r.p[i + 1]);
          else {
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
    if (sa && Math.hypot(x - sa.x, z - sa.z) < sa.r) return SIXT_NAME;
    const rd = this.roadAt(x, z, 25, true);
    if (rd && rd.dist < rd.road.w / 2 + 6) return rd.road.n!;
    return this.district(x, z);
  }

  public isOnRoadSurface(x: number, z: number): boolean {
    const rd = this.roadAt(x, z, 15);
    if (rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 - 0.5) return true;
    for (const l of this.lotRings) if (inPoly(x, z, l)) return this.isFree(x, z, 2.5);
    return false;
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
    const ra = this.roundabout;
    if (ra && Math.hypot(ra.x - x, ra.z - z) < maxDist) {
      return { x: ra.x, z: ra.z, islandRadius: ra.island, clearRadius: ra.clear, obstacles: [] };
    }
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
      clearRadius: rd.radius + 6.4,
      obstacles: [
        ...best.bollards.map((b) => ({ x: b.x, z: b.z, r: 0.25 })),
        ...best.lamps.map((l) => ({ x: l.x, z: l.z, r: 0.3 })),
        ...best.planters.map((pl) => ({ x: pl.x, z: pl.z, r: 1.2 })),
        ...best.umbrellas.map((u) => ({ x: u.x, z: u.z, r: 1.5 })),
      ],
    };
  }

  /** Street-facing walls near the station, along the forecourt and round the car parks */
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
      if (b.p || b.x || b.k === 'roof' || (b.mh && b.mh > 0.2) || TOWER_IDS.has(b.i)) continue;
      if (b.h < 5.5) continue;
      const ring = b.ro ?? b.o;
      const sA = Math.sign(ringArea(ring)) || 1;
      const [cx, cz] = ringCentroid(ring);
      if (!inBox(cx, cz, PLAY, -30) && !(b.t === 'a' && inBox(cx, cz, PLAY, 60))) continue;
      for (let i = 0, n = ring.length; i < n; i += 2) {
        const j = (i + 2) % n;
        const x1 = ring[i];
        const z1 = ring[i + 1];
        const dx = ring[j] - x1;
        const dz = ring[j + 1] - z1;
        const len = Math.hypot(dx, dz);
        if (len < 5.5) continue;
        const nx = (dz / len) * sA;
        const nz = (-dx / len) * sA;
        const t = 0.35 + hash(b.i * 31 + i * 7) * 0.3;
        const mx = x1 + dx * t;
        const mz = z1 + dz * t;
        if (!this.isFree(mx + nx * 1.1, mz + nz * 1.1, 0.35)) continue;
        if (!this.isFree(mx + nx * 2.6, mz + nz * 2.6, 0.5)) continue;
        const rd = this.roadAt(mx + nx * 4.0, mz + nz * 4.0, 22);
        if (!rd || rd.road.c > 3) continue;
        const distSpawn = Math.hypot(mx - sx, mz - sz);
        const score = (distSpawn < 120 ? 100 - distSpawn * 0.5 : 0) + (b.t === 'a' || b.t === 'p' ? 30 : 0) + (rd.road.c <= 2 ? 15 : 0) + Math.min(12, len * 0.4);
        candidates.push({ x: mx, y: 1.9 + hash(b.i * 13 + i) * 0.85, z: mz, nx, nz, distSpawn, score, scale: 0.92 + hash(b.i * 19 + i) * 0.25 });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const chosen: StickerWallSpot[] = [];
    const pickZone = (filter: (c: Candidate) => boolean, maxCount: number, minSpacing: number) => {
      let added = 0;
      for (const c of candidates) {
        if (added >= maxCount) break;
        if (!filter(c)) continue;
        if (chosen.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < minSpacing)) continue;
        chosen.push({ x: c.x, y: c.y, z: c.z, nx: c.nx, nz: c.nz, scale: c.scale });
        added++;
      }
    };
    pickZone((c) => c.distSpawn >= 8 && c.distSpawn <= 120, 7, 20);
    pickZone((c) => c.distSpawn > 120 && c.distSpawn <= 400, 7, 45);
    pickZone((c) => c.distSpawn > 400, 6, 80);
    return chosen;
  }

  public update(elapsedTime: number, camera: THREE.Camera): void {
    this.palmWind.value = elapsedTime;
    if (this.horizon) this.horizon.position.set(camera.position.x, 0, camera.position.z);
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

function prettyName(n: string): string {
  if (/Mòdul|Module/i.test(n)) return n.replace(/^.*?(Mòdul|Module)\s*/i, 'Terminal · Mòdul ');
  if (/Aeroport de Palma/i.test(n)) return 'Aeroport de Palma · Terminal';
  return n;
}

function gridInsert(grid: Map<number, number[]>, cell: number, x1: number, z1: number, x2: number, z2: number, id: number, pad = 0): void {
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

function reversePolyline(p: Ring): Ring {
  const r: Ring = [];
  for (let i = p.length - 2; i >= 0; i -= 2) r.push(p[i], p[i + 1]);
  return r;
}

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

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
