import type { CityConfig } from '../munich/cityConfig';
import { buildNewYorkLandmarks, drawNewYorkFlag, NEWYORK_REPLACED_BUILDING_IDS, WASHINGTON_ARCH } from './newyorkLandmarks';

/**
 * Lower Fifth Avenue / Greenwich Village (~1.2 x 1.3 km playable): Fifth Avenue from the
 * Flatiron District down to Washington Square (SIXT station around 14th Street, Item Drive
 * southbound), Union Square to the east, the brownstone side streets of the Village to the west.
 * Coordinates: metres around the Washington Square Arch, +x = east, +z = south.
 */
export const NEWYORK_CONFIG: CityConfig = {
  id: 'newyork',
  dataUrl: '/data/newyork.json',
  cityName: 'New York',
  groupName: 'NewYorkVillage',
  preparingLabel: 'Preparing Greenwich Village',
  play: { minX: -480, maxX: 720, minZ: -980, maxZ: 280 },
  backdrop: 300,
  sixtStreet: 'Fifth Avenue',
  sixtNear: { x: 314, z: -580 },
  sixtLabel: 'SIXT Fifth Avenue',
  itemDriveStreet: 'Fifth Avenue',
  runMinWidth: 7,
  driveDir: { x: -0.477, z: 0.879 },
  itemDriveStart: { x: 262, z: -490 },
  itemDriveEnd: { x: 64, z: -131, width: 15, dx: -0.477, dz: 0.879 },
  finishGate: WASHINGTON_ARCH,
  finishGateName: 'Washington Square Arch',
  gateLeadIn: 42,
  runLoops: [],
  driveOffMinWidth: 10,
  overrides: {},
  facadeKinds: {},
  replacedBuildingIds: NEWYORK_REPLACED_BUILDING_IDS,
  // Washington Square North: the Greek Revival "Row" of 1830s town houses (no shop fronts)
  facadeZone(_b, cx, cz) {
    const ax = cx - WASHINGTON_ARCH.x;
    const az = cz - WASHINGTON_ARCH.z;
    if (Math.hypot(ax, az) < 140 && az < -10) return 'klenze';
    return null;
  },
  district(x, z) {
    const ax = x - WASHINGTON_ARCH.x;
    const az = z - WASHINGTON_ARCH.z;
    if (Math.hypot(ax + 30, az - 40) < 120) return 'Washington Square';
    if (x > 420 && z < -380 && z > -680) return 'Union Square';
    if (z < -720) return 'Flatiron District';
    if (x > 380) return 'NoHo · East Village';
    if (x < -150) return 'West Village';
    return 'Greenwich Village';
  },
  buildLandmarks: buildNewYorkLandmarks,
  stickerStreets: new Set(['Fifth Avenue', 'Broadway', 'University Place', 'East 14th Street', 'West 14th Street']),
  palmBoulevards: ['Fifth Avenue'],
  candelabraStreets: ['Fifth Avenue', 'Washington Square North'],
  archBanner: { block: 'NEW YORK', script: 'Empire City', band: '#f26a21' },
  drawFlag: drawNewYorkFlag,
};
