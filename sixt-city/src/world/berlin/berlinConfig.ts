import type { CityConfig } from '../munich/cityConfig';
import { drawBerlinFlag } from '../munich/viceCityProps';
import { BERLIN_REPLACED_BUILDING_IDS, BRANDENBURGER_TOR, buildBerlinLandmarks } from './berlinLandmarks';

/**
 * Berlin Mitte around the Brandenburger Tor (~1.4 x 0.9 km playable, about 40 % of Munich):
 * Straße des 17. Juni through the Tiergarten (SIXT station, Sowjetisches Ehrenmal, Item Drive),
 * Platz des 18. März, the Brandenburger Tor (finish gate), Pariser Platz and Unter den Linden,
 * the Reichstag and the Spreebogen to the north, the Holocaust memorial to the south.
 * Coordinates: metres around the gate's centre, +x = east, +z = south.
 */
export const BERLIN_CONFIG: CityConfig = {
  id: 'berlin',
  dataUrl: '/data/berlin.json',
  cityName: 'Berlin',
  groupName: 'BerlinMitte',
  preparingLabel: 'Preparing Berlin Mitte',
  play: { minX: -820, maxX: 560, minZ: -430, maxZ: 420 },
  backdrop: 340,
  sixtStreet: 'Straße des 17. Juni',
  sixtNear: { x: -712, z: 74 },
  sixtLabel: 'SIXT Straße des 17. Juni',
  itemDriveStreet: 'Straße des 17. Juni',
  runMinWidth: 7,
  driveDir: { x: 1, z: 0 },
  // Item Drive east through the Tiergarten: Start Gate past the station, End Gate before the carriageways split
  itemDriveStart: { x: -604, z: 64.3 },
  itemDriveEnd: { x: -178, z: 18.9, width: 15.6, dx: 0.9946, dz: -0.1043 },
  finishGate: BRANDENBURGER_TOR,
  finishGateName: 'Brandenburger Tor',
  gateLeadIn: 74,
  runLoops: [],
  driveOffMinWidth: 14,
  overrides: {
    // Reichstag: pale Silesian sandstone, flat lead roof
    62935418: { c: '#d3c6a6', rc: '#6b7173' },
    15412194: { c: '#d3c6a6', rc: '#6b7173' },
    // Hotel Adlon: light stone facade with the dark copper-slate mansard
    32080846: { c: '#ebe1cb', rc: '#4f5759', rs: 'hipped' },
    // US embassy (pale limestone) and Akademie der Künste (glass front)
    195257482: { c: '#e4dccb', rc: '#8b8f92' },
    237816189: { c: '#a9bcc4' },
  },
  facadeKinds: {},
  replacedBuildingIds: BERLIN_REPLACED_BUILDING_IDS,
  // Pariser Platz: rebuilt stone palais around the square (no shop fronts)
  facadeZone(_b, cx, cz) {
    if (cx > 15 && cx < 150 && cz > -115 && cz < 95) return 'klenze';
    return null;
  },
  district(x, z) {
    if (x > -20 && x < 140 && z > -70 && z < 60) return 'Pariser Platz';
    if (z < -150 && x < 80) return 'Spreebogen · Regierungsviertel';
    if (x >= 140 && z > -150 && z < 80) return 'Unter den Linden · Mitte';
    if (x > -40 && x < 220 && z >= 150) return 'Ministergärten';
    if (x < -40) return 'Großer Tiergarten';
    return 'Mitte';
  },
  buildLandmarks: buildBerlinLandmarks,
  stickerStreets: new Set(['Straße des 17. Juni', 'Pariser Platz', 'Unter den Linden', 'Ebertstraße']),
  palmBoulevards: ['Straße des 17. Juni', 'Unter den Linden', 'Ebertstraße', 'Scheidemannstraße', 'Wilhelmstraße', 'Friedrich-Ebert-Platz'],
  // Schinkel-style candelabra on the royal axis
  candelabraStreets: ['Straße des 17. Juni', 'Pariser Platz', 'Unter den Linden', 'Platz des 18. März'],
  archBanner: { block: 'BERLIN', script: 'Spree City', band: '#e3001b' },
  drawFlag: drawBerlinFlag,
};
