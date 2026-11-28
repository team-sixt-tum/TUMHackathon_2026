import * as THREE from 'three';
import type { TrafficRoad } from '../police/TrafficNetwork';
import type { UpsellRunPath } from '../upsell/UpsellRun';

export type MapId = 'munich' | 'miami';

export const MAP_IDS: MapId[] = ['munich', 'miami'];

export const MAP_LABELS: Record<MapId, { name: string; subtitle: string }> = {
  munich: { name: 'München', subtitle: 'MÜNCHEN INNENSTADT • OPEN WORLD' },
  miami: { name: 'Miami Beach', subtitle: 'MIAMI BEACH • OPEN WORLD' },
};

/** Reads `?map=` from the URL; Munich is the default. */
export function getMapIdFromUrl(): MapId {
  const id = new URLSearchParams(window.location.search).get('map');
  return id === 'miami' ? 'miami' : 'munich';
}

export interface SpawnPose {
  x: number;
  z: number;
  /** heading; forward = (sin(yaw), cos(yaw)) in XZ */
  yaw: number;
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
}

/** Everything the engine needs to know about the world the player is in. */
export interface GameMap {
  readonly id: MapId;
  readonly group: THREE.Object3D;
  readonly playerSpawn: SpawnPose;
  /** one parking spot per fleet car (VEHICLE_REGISTRY order) */
  readonly vehicleSpawns: SpawnPose[];
  readonly minimap: MinimapSource;
  /** Lighting mood: Miami golden hour or a clear Munich afternoon */
  readonly atmosphere: 'sunset' | 'daylight';
  /** The sun shadow frustum must follow the player on large maps */
  readonly followShadows: boolean;
  /** Required map data attribution shown in the HUD (e.g. OpenStreetMap) */
  readonly attribution?: string;

  /** Boulevard the SIXT upgrade run (collectable booking options) is laid out on */
  readonly upsellRun?: UpsellRunPath | null;

  /**
   * Roads for AI traffic (police patrols): drivable centre lines with width / lanes / one-way,
   * already clipped well inside the playable area. Maps without traffic leave this out.
   */
  getTrafficRoads?(edgeMargin: number): TrafficRoad[];

  /** Drivable route (flat [x0, z0, ...]) between two points, for the minimap navigation */
  findRoute?(fromX: number, fromZ: number, toX: number, toZ: number): number[] | null;
  /** Point `dist` metres down the road ahead of (x, z) in drive direction (hx, hz) */
  roadPointAhead?(x: number, z: number, hx: number, hz: number, dist: number, maxSnap?: number): { x: number; z: number; dx: number; dz: number } | null;

  getLocationName(x: number, z: number): string;
  /** A street or parking area: a good place to put a rescued car back */
  isOnRoadSurface(x: number, z: number): boolean;
  /** Car drove into water (rescue) */
  isInWater(x: number, y: number, z: number): boolean;
  /** Named sight within reach, for HUD notifications */
  landmarkNear(x: number, z: number): string | null;
  /** Optional clear scenic road polyline for the post-booking drive-off cutscene */
  getDriveOffRoute?(): Array<{ x: number; z: number }>;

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
