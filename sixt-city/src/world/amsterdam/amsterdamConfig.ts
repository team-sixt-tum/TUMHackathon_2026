import type { BuildingOverride, CityConfig } from '../munich/cityConfig';
import { AMSTERDAM_REPLACED_BUILDING_IDS, buildAmsterdamLandmarks, RIJKSMUSEUM_PASSAGE } from './amsterdamLandmarks';
import { CANAL_HOUSES, CANAL_HOUSE_STRIDE } from './amsterdamGen';

/**
 * Amsterdam flag: red - black - red with the three white St Andrew's crosses (saltires) of the
 * city arms side by side on the black band.
 */
export function drawAmsterdamFlag(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#e3001b';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#111111';
  ctx.fillRect(0, h / 3, w, h / 3);
  ctx.strokeStyle = '#ffffff';
  ctx.lineCap = 'butt';
  const s = h * 0.27;
  ctx.lineWidth = s * 0.26;
  for (const cx of [w * 0.3, w * 0.5, w * 0.7]) {
    ctx.beginPath();
    ctx.moveTo(cx - s / 2, h / 2 - s / 2);
    ctx.lineTo(cx + s / 2, h / 2 + s / 2);
    ctx.moveTo(cx + s / 2, h / 2 - s / 2);
    ctx.lineTo(cx - s / 2, h / 2 + s / 2);
    ctx.stroke();
  }
}

/** Dark canal-house brick shades and slate / black-glazed tile roofs */
const CANAL_BRICK = ['#5a2f26', '#6b3528', '#4a2a24', '#743d2c', '#5e3a30', '#3f2a26', '#7a4634', '#62302a'];
const CANAL_ROOF = ['#2f3236', '#3a3433', '#45403c', '#2b2d31'];

/** narrow gabled canal houses (ids and facade data come from tools/amsterdam/canal-houses.mjs) */
const canalHouseIds = new Set<number>();
const canalOverrides: Record<number, BuildingOverride> = {};
for (let i = 0; i < CANAL_HOUSES.length; i += CANAL_HOUSE_STRIDE) {
  const id = CANAL_HOUSES[i];
  const k = (id * 2654435761) >>> 0;
  canalHouseIds.add(id);
  canalOverrides[id] = { c: CANAL_BRICK[k % CANAL_BRICK.length], rc: CANAL_ROOF[(k >>> 8) % CANAL_ROOF.length], rs: 'gabled' };
}

const BOULEVARD_N = { x: 0.6391, z: -0.7726 };

/**
 * Amsterdam Museumkwartier and the southern canal ring (~1.0 x 1.15 km playable): Stadhouderskade
 * along the Singelgracht from Leidseplein (SIXT station, Item Drive) to the Rijksmuseum, whose
 * cycle passage is the finish gate; Museumplein with the "I SIXT AMS" letters and the
 * Concertgebouw to the south; Spiegelgracht, Lijnbaansgracht, Prinsengracht and Keizersgracht to
 * the north. Coordinates: metres around the centre of the Rijksmuseum passage, +x = east, +z = south.
 */
export const AMSTERDAM_CONFIG: CityConfig = {
  id: 'amsterdam',
  dataUrl: '/data/amsterdam.json',
  cityName: 'Amsterdam',
  groupName: 'AmsterdamGrachtengordel',
  preparingLabel: 'Preparing the Amsterdam canal ring',
  play: { minX: -560, maxX: 420, minZ: -620, maxZ: 520 },
  backdrop: 300,
  sixtStreet: 'Stadhouderskade',
  sixtNear: { x: -244, z: -205 },
  sixtLabel: 'SIXT Stadhouderskade',
  itemDriveStreet: 'Stadhouderskade',
  runMinWidth: 7,
  driveDir: { x: 0.779, z: 0.627 },
  // Item Drive south-east along the Singelgracht: Start Gate past the station, End Gate before the
  // run turns off into the Rijksmuseum forecourt
  itemDriveStart: { x: -184, z: -187.6 },
  itemDriveEnd: { x: 18.5, z: -91.6, width: 15.6, dx: 0.7794, dz: 0.6265 },
  finishGate: RIJKSMUSEUM_PASSAGE,
  finishGateName: 'Rijksmuseum',
  gateLeadIn: 46,
  runLoops: [],
  driveOffMinWidth: 14,
  overrides: {
    ...canalOverrides,
    // Concertgebouw: red brick with pale stone dressings, grey slate roof
    46696080: { c: '#a95440', rc: '#5a5f63' },
    ...Object.fromEntries(
      [754269603, 754269604, 754269605, 754269606, 754269607, 754269608, 754269609, 754269610, 754269611, 754276795, 754276796, 754276797].map(
        (id) => [id, { c: '#a95440', rc: '#4f5458' }]
      )
    ),
    // Stedelijk (white brick + the white "bathtub") and the Van Gogh Museum (grey stone)
    44508819: { c: '#eeeae2' },
    46043760: { c: '#b9bcbd', rc: '#8e9396' },
  },
  facadeKinds: {},
  replacedBuildingIds: AMSTERDAM_REPLACED_BUILDING_IDS,
  // canal houses: tall windows, no shop fronts
  facadeZone(b) {
    return canalHouseIds.has(b.i) ? 'klenze' : null;
  },
  district(x, z) {
    if (Math.hypot(x, z) < 85) return 'Rijksmuseum';
    if (Math.hypot(x + 290, z + 372) < 95) return 'Leidseplein';
    const north = x * BOULEVARD_N.x + z * BOULEVARD_N.z;
    if (north > 90) {
      if (x > 60 && x < 360 && z > -520) return 'Spiegelkwartier';
      return 'Grachtengordel';
    }
    if (x < -420 && z < 40) return 'Vondelpark';
    if (x < -40 && x > -470 && z > 30 && z < 470) return 'Museumplein';
    return 'Museumkwartier';
  },
  buildLandmarks: buildAmsterdamLandmarks,
  stickerStreets: new Set(['Stadhouderskade', 'Leidseplein', 'Spiegelgracht', 'Nieuwe Spiegelstraat', 'Weteringschans']),
  palmBoulevards: ['Stadhouderskade'],
  // historic canal lamps along the grachten and the museum boulevards
  candelabraStreets: [
    'Stadhouderskade',
    'Museumstraat',
    'Spiegelgracht',
    'Lijnbaansgracht',
    'Prinsengracht',
    'Keizersgracht',
    'Nieuwe Spiegelstraat',
    'Paulus Potterstraat',
  ],
  archBanner: { block: 'AMSTERDAM', script: 'Canal City', band: '#e3001b' },
  drawFlag: drawAmsterdamFlag,
};
