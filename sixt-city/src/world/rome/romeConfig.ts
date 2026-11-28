import type { BuildingOverride, CityConfig } from '../munich/cityConfig';
import { hash } from '../munich/geometry';
import { ARCO_DI_COSTANTINO, buildRomeLandmarks, drawItalianFlag, ROME_REPLACED_BUILDING_IDS } from './romeLandmarks';

/** Rome's palette: terracotta, ochre, Pompeian red and pale travertine facades under coppi tile roofs */
const ROMAN_WALLS = [
  '#d9a066', '#e0b07a', '#c9824f', '#e6c18f', '#d48a5a', '#b8643f', '#e8cfa2', '#cf9a5e',
  '#a9553a', '#e3b884', '#d7b48a', '#c26f48', '#efd9b4', '#dba876', '#bd7a4e', '#e9c99a',
];
const ROMAN_ROOFS = ['#b0583b', '#a24f36', '#bb6443', '#9a4a33', '#b86a4c', '#a85d42'];

const EXPLICIT: Record<number, BuildingOverride> = {
  // Palazzo Venezia: rusticated travertine-grey early Renaissance palazzo with crenellations
  140186882: { c: '#d8cdb5', rc: '#9a5a40' },
  19367397: { c: '#d6caae', rc: '#9a5a40' },
  // churches of the Fora: travertine fronts
  13250041: { c: '#e7dcc6', rc: '#7d7f80' },
  12948831: { c: '#e3d6bb' },
  93504768: { c: '#e4d7bc', rc: '#7d7f80' },
  140383956: { c: '#e7d8b8' },
};

/**
 * Every OSM building without an explicit colour gets a Roman facade (looked up lazily by id, so
 * the shared builder needs no city specific palette).
 */
const ROMAN_OVERRIDES = new Proxy(EXPLICIT, {
  get(target, key) {
    const id = Number(key);
    if (!Number.isFinite(id)) return undefined;
    const own = target[id];
    if (own) return own;
    const r = hash(id * 3 + 11);
    const r2 = hash(id * 7 + 5);
    return { c: ROMAN_WALLS[Math.floor(r * ROMAN_WALLS.length)], rc: ROMAN_ROOFS[Math.floor(r2 * ROMAN_ROOFS.length)] };
  },
}) as Record<number, BuildingOverride>;

/**
 * Rome: Via dei Fori Imperiali from Piazza Venezia to the Colosseum (~1.2 x 1.05 km playable):
 * SIXT station below the Vittoriano by Trajan's Forum, the Item Drive south-east past the Fora of
 * Caesar, Augustus and Nerva, finish through the centre arch of the Arco di Costantino.
 * Coordinates: metres around the arch's centre, +x = east, +z = south.
 */
export const ROME_CONFIG: CityConfig = {
  id: 'rome',
  dataUrl: '/data/rome.json',
  cityName: 'Rome',
  groupName: 'RomaCentro',
  preparingLabel: 'Preparing Roma · Fori Imperiali',
  play: { minX: -800, maxX: 380, minZ: -800, maxZ: 260 },
  backdrop: 340,
  sixtStreet: 'Via dei Fori Imperiali',
  sixtNear: { x: -468, z: -521 },
  sixtLabel: 'SIXT Via dei Fori Imperiali',
  itemDriveStreet: 'Via dei Fori Imperiali',
  runMinWidth: 7,
  driveDir: { x: 0.8, z: 0.6 },
  // Item Drive south-east along the Fora: Start Gate past the station, End Gate before Piazza del Colosseo
  itemDriveStart: { x: -372, z: -450 },
  itemDriveEnd: { x: -50, z: -204, width: 20, dx: 0.8168, dz: 0.5769 },
  finishGate: ARCO_DI_COSTANTINO,
  finishGateName: 'Arco di Costantino',
  gateLeadIn: 150,
  runLoops: [],
  driveOffMinWidth: 14,
  overrides: ROMAN_OVERRIDES,
  facadeKinds: {},
  replacedBuildingIds: ROME_REPLACED_BUILDING_IDS,
  // Piazza Venezia and the Campidoglio: stone palazzi (no shop fronts)
  facadeZone(_b, cx, cz) {
    if (cx < -680 && cz < -560) return 'klenze';
    return null;
  },
  district(x, z) {
    if (Math.hypot(x - 142, z + 64) < 140) return 'Colosseo';
    if (Math.hypot(x, z) < 60) return 'Arco di Costantino';
    if (x < -680 && z < -560) return 'Piazza Venezia';
    if (x < -560 && z > -640 && z < -380) return 'Vittoriano · Campidoglio';
    if (x > -560 && x < -420 && z < -600) return 'Foro di Traiano';
    // signed side of Via dei Fori Imperiali (north-east = Monti, south-west = Foro Romano)
    const side = (x + 470) * 0.6 - (z + 523) * 0.8;
    if (x < 0 && z < -150 && Math.abs(side) < 45) return 'Via dei Fori Imperiali';
    if (x < -120 && z > -460 && side < 0) return z > -150 ? 'Palatino' : 'Foro Romano';
    if (x >= -120 && x < 60 && z > -200 && z < 0) return 'Piazza del Colosseo';
    if (z > 40) return 'Celio';
    if (side > 0) return 'Rione Monti';
    return 'Roma Centro';
  },
  buildLandmarks: buildRomeLandmarks,
  stickerStreets: new Set(['Via dei Fori Imperiali', 'Via Cavour', 'Via Nicola Salvi', 'Via del Colosseo', 'Piazza Venezia']),
  palmBoulevards: ['Via dei Fori Imperiali', 'Via di San Gregorio'],
  // cast-iron candelabra along the imperial boulevard
  candelabraStreets: ['Via dei Fori Imperiali', 'Piazza Venezia', 'Via di San Gregorio'],
  archBanner: { block: 'ROMA', script: 'Eterna City', band: '#c8102e' },
  drawFlag: drawItalianFlag,
};
