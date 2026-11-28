import type { MapId } from '../GameMap';
import type { MunichLandmarksOptions, MunichLandmarksResult } from './munichLandmarks';
import type { Box, MunichBuilding } from './types';
import type { CityArchBanner, FlagDrawer } from './viceCityProps';

/** Architectural realism fixes for prominent OSM buildings (missing heights, wrong roof colours / shapes) */
export interface BuildingOverride {
  c?: string;
  rc?: string;
  rs?: string;
  rh?: number;
  h?: number;
}

/**
 * Everything city specific the OSM city builder (MunichMap) needs: data file, playable box,
 * where the SIXT station and the Item Drive are, bespoke landmarks and facade styling.
 */
export interface CityConfig {
  id: MapId;
  /** e.g. '/data/munich.json' */
  dataUrl: string;
  cityName: string;
  groupName: string;
  /** loading screen stage after the data arrived */
  preparingLabel: string;
  /** playable area; everything beyond is a non-collidable backdrop */
  play: Box;
  backdrop: number;
  /** street the SIXT pop-up station and the fleet stand on */
  sixtStreet: string;
  sixtNear: { x: number; z: number };
  /** HUD location name inside the station */
  sixtLabel: string;
  /** boulevard the Item Drive (upgrade run) follows */
  itemDriveStreet: string;
  /** further street names chained into the run */
  runStreets?: string[];
  /** run pieces narrower than this are not used as a start / reversed */
  runMinWidth: number;
  /** rough unit direction the fleet faces and the run is driven in */
  driveDir: { x: number; z: number };
  itemDriveStart: { x: number; z: number };
  itemDriveEnd: { x: number; z: number; width: number; dx: number; dz: number };
  /** gateway the run finishes in; local +Z (sin yaw, cos yaw) points back down the run */
  finishGate: { x: number; z: number; yaw: number; depth: number; archWidth: number; archHeight: number };
  finishGateName: string;
  /** distance before the gate where the run leaves the carriageway onto the gate axis */
  gateLeadIn: number;
  /** named half-circle streets that branch off the run and rejoin it */
  runLoops: string[];
  /** minimum road width for the post-booking drive-off route */
  driveOffMinWidth: number;
  overrides: Record<number, BuildingOverride>;
  /** facade shader kind per OSM id (e.g. 7, 8 Munich special facades) */
  facadeKinds: Record<number, number>;
  replacedBuildingIds: Set<number>;
  /** historic palais corridor styling (no shop fronts) */
  facadeZone?(b: MunichBuilding, cx: number, cz: number): 'klenze' | 'gaertner' | null;
  district(x: number, z: number): string;
  buildLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult;
  /** streets whose facades are preferred for decorative stickers */
  stickerStreets: Set<string>;
  /** boulevards lined with palm colonnades on both kerbs (added to the shared Munich list) */
  palmBoulevards?: string[];
  /** streets with historic candelabra lamps (added to the shared Munich list) */
  candelabraStreets?: string[];
  /** welcome arch banner at the SIXT station (default: BLAU Weiß City) */
  archBanner?: CityArchBanner;
  /** flag on the welcome arch pylons (default: Bavarian Rautenflagge) */
  drawFlag?: FlagDrawer;
  /** zones where overly dense OSM tree clusters are thinned to at least `minSpacing` metres */
  treeThinZones?: Array<{ minX: number; maxX: number; minZ: number; maxZ: number; minSpacing: number }>;
  /** extra palms and leafy trees for otherwise bare green lawns */
  extraTrees?: Array<{ x: number; z: number; kind: 'palm' | 'tree' }>;
}
