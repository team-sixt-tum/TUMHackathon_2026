import * as THREE from 'three';
import type { PedestrianMapInput } from '../npcs/PedestrianNetwork';
import type { TrafficRoad } from '../police/TrafficNetwork';
import type { UpsellRunPath } from '../upsell/UpsellRun';
import type { MerchStoreSpot } from './MerchStore';

export type MapId = 'munich' | 'berlin' | 'mallorca' | 'paris' | 'barcelona' | 'rome' | 'amsterdam' | 'newyork' | 'hamburg' | 'frankfurt';

export const MAP_LABELS: Record<
  MapId,
  { name: string; city: string; subtitle: string; runStreet: string; finishGate: string; outroRoute: string }
> = {
  munich: {
    name: 'München',
    city: 'Munich',
    subtitle: 'MÜNCHEN INNENSTADT • OPEN WORLD',
    runStreet: 'Ludwigstraße',
    finishGate: 'Siegestor',
    outroRoute: 'LUDWIGSTRASSE → SIEGESTOR · MUNICH',
  },
  berlin: {
    name: 'Berlin',
    city: 'Berlin',
    subtitle: 'BERLIN MITTE • OPEN WORLD',
    runStreet: 'Straße des 17. Juni',
    finishGate: 'Brandenburger Tor',
    outroRoute: 'STRASSE DES 17. JUNI → BRANDENBURGER TOR · BERLIN',
  },
  mallorca: {
    name: 'Mallorca',
    city: 'Palma',
    subtitle: 'AEROPORT DE PALMA • MALLORCA • OPEN WORLD',
    runStreet: 'Aeroport de Palma',
    finishGate: 'Porta de Mallorca',
    outroRoute: 'AEROPORT DE PALMA → PORTA DE MALLORCA',
  },
  paris: {
    name: 'Paris',
    city: 'Paris',
    subtitle: 'PARIS CHAMPS-ÉLYSÉES • OPEN WORLD',
    runStreet: 'Avenue des Champs-Élysées',
    finishGate: 'Arc de Triomphe',
    outroRoute: 'CHAMPS-ÉLYSÉES → ARC DE TRIOMPHE · PARIS',
  },
  barcelona: {
    name: 'Barcelona',
    city: 'Barcelona',
    subtitle: 'BARCELONA EIXAMPLE • OPEN WORLD',
    runStreet: 'Passeig de Sant Joan',
    finishGate: 'Arc de Triomf',
    outroRoute: 'PASSEIG DE SANT JOAN → ARC DE TRIOMF · BARCELONA',
  },
  rome: {
    name: 'Roma',
    city: 'Rome',
    subtitle: 'ROMA · FORI IMPERIALI • OPEN WORLD',
    runStreet: 'Via dei Fori Imperiali',
    finishGate: 'Arco di Costantino',
    outroRoute: 'VIA DEI FORI IMPERIALI → ARCO DI COSTANTINO · ROMA',
  },
  amsterdam: {
    name: 'Amsterdam',
    city: 'Amsterdam',
    subtitle: 'AMSTERDAM GRACHTENGORDEL • OPEN WORLD',
    runStreet: 'Stadhouderskade',
    finishGate: 'Rijksmuseum',
    outroRoute: 'STADHOUDERSKADE → RIJKSMUSEUM · AMSTERDAM',
  },
  newyork: {
    name: 'New York',
    city: 'New York',
    subtitle: 'GREENWICH VILLAGE • OPEN WORLD',
    runStreet: 'Fifth Avenue',
    finishGate: 'Washington Square Arch',
    outroRoute: 'FIFTH AVENUE → WASHINGTON SQUARE ARCH · NEW YORK',
  },
  hamburg: {
    name: 'Hamburg',
    city: 'Hamburg',
    subtitle: 'HAMBURG ALTSTADT • OPEN WORLD',
    runStreet: 'Ballindamm',
    finishGate: 'Hamburger Rathaus',
    outroRoute: 'BALLINDAMM → HAMBURGER RATHAUS · HAMBURG',
  },
  frankfurt: {
    name: 'Frankfurt',
    city: 'Frankfurt',
    subtitle: 'FRANKFURT AM MAIN • OPEN WORLD',
    runStreet: 'Neue Mainzer Straße',
    finishGate: 'Eschenheimer Turm',
    outroRoute: 'NEUE MAINZER STRASSE → ESCHENHEIMER TURM · FRANKFURT',
  },
};

const MAP_IDS = Object.keys(MAP_LABELS) as MapId[];

/** City picked via ?map=berlin (or the city switch on the loading screen, remembered locally) */
export function getSelectedMapId(): MapId {
  if (typeof window === 'undefined') return 'munich';
  const q = new URLSearchParams(window.location.search).get('map');
  if (q && (MAP_IDS as string[]).includes(q)) return q as MapId;
  try {
    const stored = window.localStorage.getItem('sixtcity.map');
    if (stored && (MAP_IDS as string[]).includes(stored)) return stored as MapId;
  } catch {
    /* storage blocked */
  }
  return 'munich';
}

/** Reloads the game in another city */
export function switchMap(id: MapId): void {
  try {
    window.localStorage.setItem('sixtcity.map', id);
  } catch {
    /* storage blocked */
  }
  const url = new URL(window.location.href);
  url.searchParams.set('map', id);
  window.location.href = url.toString();
}

export interface SpawnPose {
  x: number;
  z: number;
  /** heading; forward = (sin(yaw), cos(yaw)) in XZ */
  yaw: number;
}

/** Street-facing exterior building wall spot suitable for a decorative SIXT sticker */
export interface StickerWallSpot {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  scale?: number;
}

/** Named sight (Sehenswürdigkeit) rendered on the minimap */
export interface MinimapLandmark {
  name: string;
  x: number;
  z: number;
  /** true for curated iconic sights; false for secondary named buildings */
  featured?: boolean;
}

/**
 * Pre-rendered top-down map for the HUD minimap.
 * Canvas pixel = (world - min) * pxPerMeter.
 */
export interface MinimapSource {
  canvas: HTMLCanvasElement;
  minX: number;
  minZ: number;
  pxPerMeter: number;
  /** true: the view follows the player; false: the whole map is shown */
  followPlayer: boolean;
  /** metres shown across the minimap */
  viewMeters: number;
  /** fixed view centre when followPlayer is false */
  centerX: number;
  centerZ: number;
  backgroundColor: string;
  /** Named sights / landmarks shown inside the minimap */
  landmarks?: MinimapLandmark[];
}

/** Everything the engine needs to know about the world the player is in. */
export interface GameMap {
  readonly id: MapId;
  readonly group: THREE.Object3D;
  readonly playerSpawn: SpawnPose;
  /** one parking spot per fleet car (VEHICLE_REGISTRY order) */
  readonly vehicleSpawns: SpawnPose[];
  readonly minimap: MinimapSource;
  /** Lighting mood */
  readonly atmosphere: 'sunset' | 'daylight';
  /** The sun shadow frustum must follow the player on large maps */
  readonly followShadows: boolean;
  /** Required map data attribution shown in the HUD (e.g. OpenStreetMap) */
  readonly attribution?: string;

  /** Glass merch pavilion near the SIXT station (the wardrobe opens there), if the map has room for one */
  readonly merchStore?: MerchStoreSpot | null;

  /** Boulevard the SIXT upgrade run (collectable booking options) is laid out on */
  readonly upsellRun?: UpsellRunPath | null;

  /**
   * Roads for AI traffic (police patrols): drivable centre lines with width / lanes / one-way,
   * already clipped well inside the playable area. Maps without traffic leave this out.
   */
  getTrafficRoads?(edgeMargin: number): TrafficRoad[];

  /**
   * Walkway / obstacle data for pedestrian NPCs (sidewalks, pedestrian zones, park paths,
   * building/water/carriageway queries). Maps without pedestrian NPCs leave this out.
   */
  getPedestrianData?(edgeMargin: number): PedestrianMapInput;

  /** Drivable route (flat [x0, z0, ...]) between two points, for the minimap navigation */
  findRoute?(fromX: number, fromZ: number, toX: number, toZ: number): number[] | null;
  /** Point `dist` metres down the road ahead of (x, z) in drive direction (hx, hz) */
  roadPointAhead?(x: number, z: number, hx: number, hz: number, dist: number, maxSnap?: number): { x: number; z: number; dx: number; dz: number } | null;

  getLocationName(x: number, z: number): string;
  /** A street or parking area: a good place to put a rescued car back */
  isOnRoadSurface(x: number, z: number): boolean;
  /** Car drove into water (rescue) */
  isInWater(x: number, y: number, z: number): boolean;
  /** Named sight within reach, for the minimap */
  landmarkNear(x: number, z: number): string | null;
  /** Optional clear scenic road polyline for the post-booking drive-off cutscene */
  getDriveOffRoute?(): Array<{ x: number; z: number }>;
  /**
   * Optional open turnaround plaza nearest to (x, z) with a round centre island a car can circle:
   * the island, the clear asphalt around it and every solid prop standing on the plaza.
   */
  getDonutPlaza?(x: number, z: number, maxDist: number): DonutPlaza | null;
  /** Optional curated street-facing building wall spots for decorative stickers */
  getStickerWallSpots?(): StickerWallSpot[];

  update(elapsedTime: number, camera: THREE.Camera): void;
  dispose(): void;
}

let activeMinimap: MinimapSource | null = null;

/** The HUD minimap reads the active map's source from here */
export function setActiveMinimapSource(source: MinimapSource | null): void {
  activeMinimap = source;
}

export function getActiveMinimapSource(): MinimapSource | null {
  return activeMinimap;
}

export interface DonutPlaza {
  x: number;
  z: number;
  /** radius of the solid centre island */
  islandRadius: number;
  /** asphalt around the island is free of buildings out to this radius */
  clearRadius: number;
  /** solid props on the plaza (bollards, lanterns, planters …) as circles */
  obstacles: Array<{ x: number; z: number; r: number }>;
}
