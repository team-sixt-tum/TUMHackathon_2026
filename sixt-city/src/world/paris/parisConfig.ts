import type { CityConfig } from '../munich/cityConfig';
import { ARC_DE_TRIOMPHE, buildParisLandmarks, champs, GRAND_PALAIS, PARIS_REPLACED_BUILDING_IDS } from './parisLandmarks';

/** Drapeau tricolore (blue, white, red) for the welcome arch pylons */
export function drawParisFlag(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#0a3d91';
  ctx.fillRect(0, 0, w / 3, h);
  ctx.fillStyle = '#f7f7f2';
  ctx.fillRect(w / 3, 0, w / 3, h);
  ctx.fillStyle = '#e1222e';
  ctx.fillRect((2 * w) / 3, 0, w - (2 * w) / 3, h);
}

const START = champs(820);
const END = champs(210);
const STATION = champs(905);

/** signed distance from the Champs-Élysées axis (+ = south side) and position along it */
const axisCoords = (x: number, z: number) => {
  const dx = x - ARC_DE_TRIOMPHE.x;
  const dz = z - ARC_DE_TRIOMPHE.z;
  const ax = Math.sin(ARC_DE_TRIOMPHE.yaw);
  const az = Math.cos(ARC_DE_TRIOMPHE.yaw);
  return { s: dx * ax + dz * az, off: -dx * az + dz * ax };
};

/**
 * Paris 8e around the Place de l'Étoile (~1.5 x 1.05 km playable, about 45 % of Munich):
 * the Avenue des Champs-Élysées from the Rond-Point up to the Arc de Triomphe (finish gate),
 * the SIXT station low down the avenue, the Item Drive up the avenue towards the Arc,
 * the twelve avenues radiating from the Étoile, the Triangle d'Or and the Haussmann blocks.
 * Coordinates: metres around the Arc's centre, +x = east, +z = south.
 */
export const PARIS_CONFIG: CityConfig = {
  id: 'paris',
  dataUrl: '/data/paris.json',
  cityName: 'Paris',
  groupName: 'ParisChampsElysees',
  preparingLabel: 'Preparing Paris · Champs-Élysées',
  play: { minX: -340, maxX: 1160, minZ: -360, maxZ: 690 },
  backdrop: 340,
  sixtStreet: 'Avenue des Champs-Élysées',
  sixtNear: STATION,
  sixtLabel: 'SIXT Champs-Élysées',
  itemDriveStreet: 'Avenue des Champs-Élysées',
  runMinWidth: 7,
  driveDir: { x: -Math.sin(ARC_DE_TRIOMPHE.yaw), z: -Math.cos(ARC_DE_TRIOMPHE.yaw) },
  // Item Drive up the avenue (WNW): Start Gate past the station, End Gate before the Étoile
  itemDriveStart: START,
  itemDriveEnd: { x: END.x, z: END.z, width: 24, dx: -Math.sin(ARC_DE_TRIOMPHE.yaw), dz: -Math.cos(ARC_DE_TRIOMPHE.yaw) },
  finishGate: ARC_DE_TRIOMPHE,
  finishGateName: 'Arc de Triomphe',
  gateLeadIn: 105,
  runLoops: [],
  driveOffMinWidth: 14,
  overrides: {
    // Grand Palais & Petit Palais: pale Beaux-Arts stone, the Grand Palais carries the bespoke glass nave
    [GRAND_PALAIS.id]: { c: '#ece3cc', rs: 'flat', h: GRAND_PALAIS.wallTop },
    19451978: { c: '#ece3cc', rc: '#5d6468' },
  },
  facadeKinds: {},
  replacedBuildingIds: PARIS_REPLACED_BUILDING_IDS,
  // Haussmann: cream limestone fronts with rusticated ground floors and the grey zinc mansards
  facadeZone(b, cx, cz) {
    if (b.h > 42 || b.m === 'glass') return null;
    if (Math.hypot(cx - ARC_DE_TRIOMPHE.x, cz - ARC_DE_TRIOMPHE.z) < 60) return null;
    return 'klenze';
  },
  district(x, z) {
    const { s, off } = axisCoords(x, z);
    const r = Math.hypot(x - ARC_DE_TRIOMPHE.x, z - ARC_DE_TRIOMPHE.z);
    if (r < 75) return 'Arc de Triomphe';
    if (r < 150) return 'Place Charles-de-Gaulle · Étoile';
    if (s > 150 && Math.abs(off) < 45) return 'Avenue des Champs-Élysées';
    if (s > 1080 && Math.abs(off) < 130) return 'Rond-Point des Champs-Élysées';
    if (off > 0 && s > 300) return 'Triangle d’Or · 8e';
    if (off <= 0 && s > 150) return 'Faubourg Saint-Honoré · 8e';
    if (x < 0 && z > 0) return 'Chaillot · 16e';
    if (x < 0) return 'Ternes · 17e';
    return 'Étoile · 8e';
  },
  buildLandmarks: buildParisLandmarks,
  stickerStreets: new Set(['Avenue des Champs-Élysées', 'Avenue George V', 'Avenue de Friedland', 'Avenue Marceau', 'Avenue de la Grande Armée']),
  palmBoulevards: ['Avenue des Champs-Élysées', 'Avenue de Friedland', 'Avenue Marceau', 'Avenue Kléber', 'Avenue de la Grande Armée', 'Avenue Foch'],
  // ornate Second-Empire candelabra on the avenue and round the Étoile
  candelabraStreets: ['Avenue des Champs-Élysées', 'Place Charles-de-Gaulle', 'Avenue George V'],
  archBanner: { block: 'PARIS', script: 'Seine City', band: '#0a3d91' },
  drawFlag: drawParisFlag,
};
