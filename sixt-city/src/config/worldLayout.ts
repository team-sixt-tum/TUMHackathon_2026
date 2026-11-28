export interface RoadSegmentDef {
  id: string;
  name: string;
  axis: 'x' | 'z';
  center: number; // X for 'z' roads, Z for 'x' roads
  min: number;
  max: number;
  width: number;
}

export interface RectBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ParkingBayDef {
  id: string;
  label: string;
  x: number;
  z: number;
  yaw: number;
}

export const WORLD_BOUNDS: RectBounds = {
  minX: -112,
  maxX: 98,
  minZ: -108,
  maxZ: 108,
};

export const ROAD_WIDTH = 14;
export const ROAD_HALF = ROAD_WIDTH / 2;
export const SIDEWALK_WIDTH = 4;
export const SIDEWALK_HEIGHT = 0.16;

/**
 * 3x3 interconnected coastal city street grid forming a continuous driving loop.
 * North = -Z, South = +Z, West = -X, East = +X (Ocean Beach).
 */
export const VERTICAL_ROAD_XS = [-80, -20, 40] as const;
export const HORIZONTAL_ROAD_ZS = [-80, 0, 80] as const;

export const ROAD_SEGMENTS: RoadSegmentDef[] = [
  // North-South Avenues
  {
    id: 'biscayne-way',
    name: 'Biscayne Way',
    axis: 'z',
    center: -80,
    min: -87,
    max: 87,
    width: ROAD_WIDTH,
  },
  {
    id: 'collins-ave',
    name: 'Collins Avenue',
    axis: 'z',
    center: -20,
    min: -87,
    max: 87,
    width: ROAD_WIDTH,
  },
  {
    id: 'ocean-drive',
    name: 'Ocean Drive',
    axis: 'z',
    center: 40,
    min: -87,
    max: 87,
    width: ROAD_WIDTH,
  },
  // East-West Boulevards
  {
    id: 'flamingo-blvd',
    name: 'Flamingo Boulevard',
    axis: 'x',
    center: -80,
    min: -87,
    max: 47,
    width: ROAD_WIDTH,
  },
  {
    id: 'sixt-plaza-way',
    name: 'SIXT Plaza Way',
    axis: 'x',
    center: 0,
    min: -87,
    max: 47,
    width: ROAD_WIDTH,
  },
  {
    id: 'palm-harbor-blvd',
    name: 'Palm Harbor Boulevard',
    axis: 'x',
    center: 80,
    min: -87,
    max: 47,
    width: ROAD_WIDTH,
  },
];

/**
 * 4 Inner city blocks enclosed by the 3x3 road network.
 * Each block spans between road edges (+/-7) + sidewalk (4) = +/-11 from road centers.
 */
export const CITY_BLOCKS = {
  /** NW: Art Deco Boutique Quarter */
  northWest: { minX: -69, maxX: -31, minZ: -69, maxZ: -11 } as RectBounds,
  /** NE: SIXT Flagship Rental Station & Accessible Parking Lot (Oceanfront!) */
  sixtStation: { minX: -9, maxX: 29, minZ: -69, maxZ: -11 } as RectBounds,
  /** SW: Miami Modern & Deco Hotel District */
  southWest: { minX: -69, maxX: -31, minZ: 11, maxZ: 69 } as RectBounds,
  /** SE: Iconic Ocean Drive Art Deco Strip */
  southEast: { minX: -9, maxX: 29, minZ: 11, maxZ: 69 } as RectBounds,
};

/** Sidewalk apron bounds around each inner block */
export const INNER_BLOCK_SIDEWALKS = {
  northWest: { minX: -73, maxX: -27, minZ: -73, maxZ: -7 } as RectBounds,
  sixtStation: { minX: -13, maxX: 33, minZ: -73, maxZ: -7 } as RectBounds,
  southWest: { minX: -73, maxX: -27, minZ: 7, maxZ: 73 } as RectBounds,
  southEast: { minX: -13, maxX: 33, minZ: 7, maxZ: 73 } as RectBounds,
};

/** Coastal zones east of Ocean Drive (X = 47+) */
export const COASTAL_ZONES = {
  promenadeMinX: 47,
  promenadeMaxX: 56,
  beachMinX: 56,
  beachMaxX: 98,
  shorelineX: 92,
  oceanMinX: 86,
  oceanMaxX: 380,
  northZ: -108,
  southZ: 108,
};

/** SIXT Flagship Station & Lot Layout inside CITY_BLOCKS.sixtStation (-9..29, -69..-11) */
export const SIXT_LAYOUT = {
  building: { minX: -6, maxX: 26, minZ: -66, maxZ: -49 } as RectBounds,
  canopy: { minX: -7, maxX: 27, minZ: -51, maxZ: -42 } as RectBounds,
  lot: { minX: -10, maxX: 30, minZ: -44, maxZ: -10 } as RectBounds,
  /** Wide flush driveway entrances connecting the lot directly to Ocean Drive and SIXT Plaza Way */
  eastDrivewayZ: { min: -28, max: -16 },
  southDrivewayX: { min: 4, max: 18 },
  /** Player spawns outside the SIXT showroom canopy facing the rental fleet & Ocean Drive */
  playerSpawn: { x: 10, y: 1.05, z: -43.5, yaw: 0 },
};

/**
 * 10 SIXT Flagship Lot bays (Row 1 north + Row 2 south with wide central aisle & clear driveway exits)
 * plus 5 Ocean Drive coastal VIP bays for a full 15-vehicle SIXT Miami Beach fleet!
 */
export const SIXT_PARKING_BAYS: ParkingBayDef[] = [
  // Row 1 — North showroom row (facing South +Z)
  { id: 'bay-1', label: '01', x: -5.5, z: -37.5, yaw: 0 },
  { id: 'bay-2', label: '02', x: 0.5, z: -37.5, yaw: 0 },
  { id: 'bay-3', label: '03', x: 6.5, z: -37.5, yaw: 0 },
  { id: 'bay-4', label: '04', x: 12.5, z: -37.5, yaw: 0 },
  { id: 'bay-5', label: '05', x: 18.5, z: -37.5, yaw: 0 },
  { id: 'bay-6', label: '06', x: 24.5, z: -37.5, yaw: 0 },

  // Row 2 — South lot row (facing South +Z toward SIXT Plaza Way, leaving East Driveway completely open)
  { id: 'bay-7', label: '07', x: -4.0, z: -21.5, yaw: 0 },
  { id: 'bay-8', label: '08', x: 2.5, z: -21.5, yaw: 0 },
  { id: 'bay-9', label: '09', x: 9.0, z: -21.5, yaw: 0 },
  { id: 'bay-10', label: '10', x: 15.5, z: -21.5, yaw: 0 },
];

/** 5 Scenic Ocean Drive coastal valet bays along the beachfront promenade curb */
export const OCEAN_DRIVE_SIXT_BAYS: ParkingBayDef[] = [
  { id: 'bay-11', label: '11', x: 44.8, z: -50.0, yaw: 0 },
  { id: 'bay-12', label: '12', x: 44.8, z: -39.0, yaw: 0 },
  { id: 'bay-13', label: '13', x: 44.8, z: 22.0, yaw: 0 },
  { id: 'bay-14', label: '14', x: 44.8, z: 35.0, yaw: 0 },
  { id: 'bay-15', label: '15', x: 44.8, z: 48.0, yaw: 0 },
];

/** Returns a human-readable district/street label for the HUD */
export function getLocationName(x: number, z: number): string {
  if (x >= COASTAL_ZONES.beachMinX) {
    return x >= COASTAL_ZONES.shorelineX - 4 ? 'Miami Beach Shoreline' : 'South Beach Sand';
  }
  if (x >= COASTAL_ZONES.promenadeMinX) {
    return 'Oceanfront Boardwalk';
  }
  if (
    x >= SIXT_LAYOUT.lot.minX - 2 &&
    x <= SIXT_LAYOUT.lot.maxX + 2 &&
    z >= SIXT_LAYOUT.building.minZ - 2 &&
    z <= SIXT_LAYOUT.lot.maxZ + 2
  ) {
    return 'SIXT Flagship Station';
  }

  // Check roads
  for (const road of ROAD_SEGMENTS) {
    const half = road.width / 2 + 2.5;
    if (road.axis === 'z' && Math.abs(x - road.center) <= half && z >= road.min - 4 && z <= road.max + 4) {
      return road.name;
    }
    if (road.axis === 'x' && Math.abs(z - road.center) <= half && x >= road.min - 4 && x <= road.max + 4) {
      return road.name;
    }
  }

  if (x > 0 && z > 0) return 'Ocean Drive Deco District';
  if (x < 0 && z > 0) return 'South Beach Midtown';
  if (x < 0 && z < 0) return 'Flamingo Art Quarter';
  return 'SIXT City Miami';
}

/** True on a street or inside the SIXT lot — a good spot to put a rescued car back on */
export function isOnRoadSurface(x: number, z: number): boolean {
  const lot = SIXT_LAYOUT.lot;
  if (x >= lot.minX && x <= lot.maxX && z >= lot.minZ && z <= lot.maxZ) return true;
  for (const road of ROAD_SEGMENTS) {
    const half = road.width / 2 - 1;
    if (road.axis === 'z' && Math.abs(x - road.center) <= half && z >= road.min && z <= road.max) return true;
    if (road.axis === 'x' && Math.abs(z - road.center) <= half && x >= road.min && x <= road.max) return true;
  }
  return false;
}

/** Deterministic PRNG (Mulberry32) so city generation is 100% reproducible */
export function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
