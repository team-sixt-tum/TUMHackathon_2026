import { Ring } from './geometry';

/** Map data format of public/data/munich.json (see tools/munich/build-map.mjs) */

export interface MunichRoad {
  /** polyline */
  p: Ring;
  /** width in metres */
  w: number;
  /** class: 0 service, 1 residential, 2 main road, 3 pedestrian street, 4 footway/path */
  c: number;
  n?: string;
  /** one-way */
  o?: 1;
  /** lanes */
  l?: number;
  /** bridge */
  b?: 1;
  /** hard surface (footways) */
  s?: 1;
}

export interface MunichBuilding {
  i: number;
  o: Ring;
  h: number;
  hs?: Ring[];
  /** min height (building parts / upper floors) */
  mh?: number;
  /** roof shape */
  rs?: string;
  rh?: number;
  c?: string;
  rc?: string;
  m?: string;
  /** building:part (detail geometry, no collision) */
  p?: 1;
  k?: string;
  /** landmark name */
  n?: string;
  /** type: c church, m monument, g city gate */
  t?: string;
  /** outline replaced by detailed parts */
  x?: 1;
}

export interface MunichPoly {
  o: Ring;
  hs?: Ring[];
  k?: number;
}

export interface MunichData {
  meta: {
    halfW: number;
    halfH: number;
    minX?: number;
    maxX?: number;
    minZ?: number;
    maxZ?: number;
    attribution: string;
  };
  buildings: MunichBuilding[];
  roads: MunichRoad[];
  areas: MunichPoly[];
  green: MunichPoly[];
  water: MunichPoly[];
  rails: Ring[];
  trees: number[];
}

export interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
