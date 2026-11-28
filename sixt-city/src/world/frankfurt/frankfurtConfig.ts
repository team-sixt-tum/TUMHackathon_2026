import type { CityConfig } from '../munich/cityConfig';
import { FRANKFURT_BUILDING_OVERRIDES } from './frankfurtData';
import { buildFrankfurtLandmarks, drawFrankfurtFlag, ESCHENHEIMER_TURM, FRANKFURT_REPLACED_BUILDING_IDS } from './frankfurtLandmarks';

/**
 * Frankfurt am Main Innenstadt (~1.2 x 1.2 km playable): the Bankenviertel along Neue Mainzer
 * Straße (SIXT station between TaunusTurm and Commerzbank Tower, Item Drive north past Main Tower,
 * Eurotheum and Opernplatz), Hochstraße east to the Eschenheimer Turm, Hauptwache and the Zeil,
 * Paulskirche, Römerberg with the Römer and the Neue Altstadt, the Kaiserdom, and the Main with the
 * Eiserner Steg over to the Sachsenhausen bank. Coordinates: metres around the Eschenheimer Turm, +x = east, +z = south.
 *
 * Finish gate: the real gateway passage of the Eschenheimer Turm (bespoke model, drivable through
 * its centre). The run leaves Hochstraße in a short curve onto the tower's axis; the passage is
 * turned onto that axis (in reality it runs north–south towards Eschenheimer Landstraße).
 */
export const FRANKFURT_CONFIG: CityConfig = {
  id: 'frankfurt',
  dataUrl: '/data/frankfurt.json',
  cityName: 'Frankfurt',
  groupName: 'FrankfurtInnenstadt',
  preparingLabel: 'Preparing Mainhattan',
  play: { minX: -740, maxX: 460, minZ: -95, maxZ: 1100 },
  backdrop: 340,
  sixtStreet: 'Neue Mainzer Straße',
  sixtNear: { x: -447, z: 704 },
  sixtLabel: 'SIXT Neue Mainzer Straße',
  itemDriveStreet: 'Neue Mainzer Straße',
  runStreets: ['Hochstraße'],
  runMinWidth: 7,
  driveDir: { x: -0.5, z: -0.86 },
  // Item Drive north through the Bankenviertel: Start Gate past the station (Taunustor), End Gate on Hochstraße
  itemDriveStart: { x: -499.8, z: 614.1 },
  itemDriveEnd: { x: -203.4, z: 58.4, width: 10.5, dx: 0.932, dz: -0.361 },
  finishGate: ESCHENHEIMER_TURM,
  finishGateName: 'Eschenheimer Turm',
  gateLeadIn: 50,
  runLoops: [],
  driveOffMinWidth: 7,
  overrides: FRANKFURT_BUILDING_OVERRIDES,
  facadeKinds: {},
  replacedBuildingIds: FRANKFURT_REPLACED_BUILDING_IDS,
  district(x, z) {
    if (z > 1060 && x > -200) return 'Sachsenhausen · Schaumainkai';
    if (z > 860) return 'Mainkai · Mainufer';
    if (x < -330 && z > 380) return 'Bankenviertel';
    if (x < -330) return 'Opernplatz · Westend';
    if (x > 120 && x < 245 && z > 650) return 'Römerberg · Altstadt';
    if (x >= 245 && z > 640) return 'Neue Altstadt · Dom';
    if (z < 130 && x > -250) return 'Eschenheimer Tor';
    if (z > 300 && z < 480) return 'Hauptwache · Zeil';
    return 'Innenstadt';
  },
  buildLandmarks: buildFrankfurtLandmarks,
  stickerStreets: new Set(['Neue Mainzer Straße', 'Hochstraße', 'Zeil', 'Römerberg', 'Berliner Straße']),
  palmBoulevards: ['Neue Mainzer Straße', 'Hochstraße', 'Berliner Straße', 'Mainkai', 'Untermainanlage'],
  // historic candelabra around the Altstadt squares and along the river
  candelabraStreets: ['Römerberg', 'Paulsplatz', 'Mainkai', 'Opernplatz', 'Saalgasse'],
  archBanner: { block: 'FRANKFURT', script: 'Mainhattan', band: '#d4121f' },
  drawFlag: drawFrankfurtFlag,
};
