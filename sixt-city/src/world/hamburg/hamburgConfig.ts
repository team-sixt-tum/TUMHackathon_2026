import type { CityConfig } from '../munich/cityConfig';
import { drawHamburgFlag } from './hamburgFlag';
import { buildHamburgLandmarks, HAMBURG_REPLACED_BUILDING_IDS, RATHAUS_PORTAL } from './hamburgLandmarks';

/**
 * Hamburg Altstadt around the Rathaus and the Binnenalster (~1.06 x 0.94 km playable):
 * Ballindamm along the Binnenalster (SIXT station, Item Drive south-west past the Alsterfontäne),
 * the Jungfernstieg corner, across Rathausmarkt and through the Rathaus tower portal (finish gate)
 * into the Rathausdiele; Mönckebergstraße with St. Petri and St. Jacobi to the east.
 * Coordinates: metres around the Rathaus tower's centre, +x = east, +z = south.
 */
export const HAMBURG_CONFIG: CityConfig = {
  id: 'hamburg',
  dataUrl: '/data/hamburg.json',
  cityName: 'Hamburg',
  groupName: 'HamburgAltstadt',
  preparingLabel: 'Preparing Hamburg Altstadt',
  play: { minX: -420, maxX: 640, minZ: -640, maxZ: 300 },
  backdrop: 340,
  sixtStreet: 'Ballindamm',
  sixtNear: { x: 444, z: -462 },
  sixtLabel: 'SIXT Ballindamm',
  itemDriveStreet: 'Ballindamm',
  // the short two-way stub at the Jungfernstieg / Bergstraße corner where the run turns onto the Rathaus axis
  runStreets: ['Jungfernstieg'],
  runMinWidth: 7,
  driveDir: { x: -0.7, z: 0.71 },
  // Item Drive south-west along the Binnenalster: Start Gate past the station, End Gate before the Jungfernstieg bend
  itemDriveStart: { x: 392.4, z: -409 },
  itemDriveEnd: { x: 201.5, z: -211.9, width: 20, dx: -0.7, dz: 0.714 },
  finishGate: RATHAUS_PORTAL,
  finishGateName: 'Hamburger Rathaus',
  // the Rathaus axis meets the run on the Jungfernstieg stub; the approach crosses Rathausmarkt
  gateLeadIn: 192,
  runLoops: [],
  driveOffMinWidth: 14,
  overrides: {},
  facadeKinds: {},
  replacedBuildingIds: HAMBURG_REPLACED_BUILDING_IDS,
  district(x, z) {
    if (Math.hypot(x, z + 10) < 60) return 'Hamburger Rathaus';
    if (x > -60 && x < 170 && z > -140 && z < 70) return 'Rathausmarkt';
    if (z < -150 && x >= 170) return 'Ballindamm · Binnenalster';
    if (z < -150 && x > -200) return 'Jungfernstieg · Binnenalster';
    if (x >= 170 && z >= -150 && z < 90) return 'Mönckebergstraße';
    if (z >= 90 && x > 200) return 'Kontorhausviertel';
    if (x <= -200 && z < -250) return 'Neustadt · Gänsemarkt';
    if (x <= -60) return 'Neuer Wall · Alsterfleet';
    return 'Altstadt';
  },
  buildLandmarks: buildHamburgLandmarks,
  stickerStreets: new Set(['Ballindamm', 'Jungfernstieg', 'Rathausmarkt', 'Mönckebergstraße', 'Bergstraße']),
  palmBoulevards: ['Ballindamm', 'Mönckebergstraße', 'Steinstraße'],
  // historic candelabra lamps along the Alster promenades and the Rathausmarkt
  candelabraStreets: ['Ballindamm', 'Jungfernstieg', 'Rathausmarkt', 'Reesendamm'],
  archBanner: { block: 'HAMBURG', script: 'Alster City', band: '#e2001a' },
  drawFlag: drawHamburgFlag,
};
