import type { Ring } from '../munich/geometry';
import type { MunichData, MunichPoly } from '../munich/types';

/** Map data format of public/data/mallorca.json (see tools/mallorca/build-map.mjs) */

export interface AeroTaxiway {
  p: Ring;
  w: number;
}

export interface AeroRunway {
  p: Ring;
  w: number;
  /** displaced threshold part of the runway */
  d: 0 | 1;
  ref: string;
}

export interface AeroStand {
  /** stand lead-in line from the taxi lane to the stop point */
  p: Ring;
  ref: string;
}

export interface AeroData {
  aprons: MunichPoly[];
  taxiways: AeroTaxiway[];
  runways: AeroRunway[];
  stands: AeroStand[];
  /** passenger boarding bridges (terminal -> aircraft door) */
  bridges: Ring[];
}

export interface ParkingLot {
  o: Ring;
  n?: string;
}

export interface MallorcaData extends MunichData {
  lots: ParkingLot[];
  aero: AeroData;
}
