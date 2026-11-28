import type { CityConfig } from '../munich/cityConfig';
import { ARC_DE_TRIOMF, BARCELONA_REPLACED_BUILDING_IDS, buildBarcelonaLandmarks, drawSenyera } from './barcelonaLandmarks';

/**
 * Barcelona around the Arc de Triomf (~1.26 x 0.96 km playable, about 35 % of Munich):
 * Passeig de Sant Joan through the Dreta de l'Eixample / Fort Pienc grid (SIXT station near Plaça de
 * Tetuan, Item Drive south-east down the boulevard), the Arc de Triomf (finish gate), Passeig de
 * Lluís Companys with its palms, the Parc de la Ciutadella with the Cascada, Sant Pere and the Born.
 * Coordinates: metres around the arch's centre, +x = east, +z = south.
 */
export const BARCELONA_CONFIG: CityConfig = {
  id: 'barcelona',
  dataUrl: '/data/barcelona.json',
  cityName: 'Barcelona',
  groupName: 'BarcelonaEixample',
  preparingLabel: 'Preparing Barcelona Eixample',
  play: { minX: -560, maxX: 700, minZ: -520, maxZ: 440 },
  backdrop: 340,
  sixtStreet: 'Passeig de Sant Joan',
  sixtNear: { x: -288, z: -289 },
  sixtLabel: 'SIXT Passeig de Sant Joan',
  itemDriveStreet: 'Passeig de Sant Joan',
  runMinWidth: 12,
  driveDir: { x: 0.7071, z: 0.7071 },
  // Item Drive south-east down the boulevard: Start Gate past the station, End Gate before Alí Bei
  itemDriveStart: { x: -249.6, z: -250 },
  itemDriveEnd: { x: -142, z: -141.8, width: 18, dx: 0.7071, dz: 0.7071 },
  finishGate: ARC_DE_TRIOMF,
  finishGateName: 'Arc de Triomf',
  gateLeadIn: 135,
  runLoops: [],
  driveOffMinWidth: 14,
  overrides: {
    // Palau de Justícia: ochre sandstone and brick, slate roofs, much taller than tagged
    12657155: { c: '#c9a679', rc: '#6f6a6b', h: 24 },
    // Domènech i Montaner's Castell dels Tres Dragons: bare red brick with ceramic crests
    33570474: { c: '#a8583f', rc: '#8c4a35' },
    // Umbracle (brick & timber slats) and Hivernacle (cast iron & glass)
    33570470: { c: '#8f4c36', rc: '#6e4a36', h: 7.5 },
    33570471: { c: '#a9c2bf', rc: '#c3d6d4', h: 8.5 },
    // Parlament (former arsenal): pale stone, grey roofs
    828814: { c: '#e2d5b6', rc: '#646c6e' },
    1188733: { c: '#e6dabd', rc: '#6b7173' },
    // Torre de les Aigües and Centre Martorell
    503552815: { c: '#d9b98f' },
    33570473: { c: '#e7dcc3', rc: '#7f7a74' },
  },
  facadeKinds: {},
  replacedBuildingIds: BARCELONA_REPLACED_BUILDING_IDS,
  // the grand 19th-century stone palais lining Passeig de Lluís Companys (no shop fronts)
  facadeZone(b, cx, cz) {
    if (b.n) return null;
    const along = cx + cz;
    const across = Math.abs(cx - cz);
    if (along > 40 && along < 470 && across > 40 && across < 120) return 'klenze';
    return null;
  },
  district(x, z) {
    if (Math.hypot(x, z) < 60) return 'Arc de Triomf';
    const along = x + z;
    const across = x - z;
    if (Math.abs(across) < 55 && along > 0 && along < 470) return 'Passeig de Lluís Companys';
    if (along >= 470 && x > 180 && z > -80) return 'Parc de la Ciutadella';
    if (x > 155 && x < 500 && z > -595 && z < -160) return "Parc de l'Estació del Nord";
    const northOfRonda = (x + 61) * -0.577 + (z + 6) * -0.817 > 0;
    if (!northOfRonda && !(along < 470 && z < -60 && x > 60)) return 'Sant Pere · El Born';
    if (Math.abs(across) < 45 && along < 0) return 'Passeig de Sant Joan';
    return across < 0 ? "Dreta de l'Eixample" : 'Fort Pienc · Eixample';
  },
  buildLandmarks: buildBarcelonaLandmarks,
  stickerStreets: new Set(['Passeig de Sant Joan', 'Passeig de Lluís Companys', 'Carrer de Trafalgar', "Carrer d'Alí Bei"]),
  // Washingtonia palms line Lluís Companys and the Ciutadella edges
  palmBoulevards: ['Passeig de Lluís Companys', 'Passeig de Sant Joan', 'Passeig de Pujades', 'Passeig de Picasso', 'Carrer de Wellington'],
  // Pere Falqués' ornate modernista lampposts
  candelabraStreets: ['Passeig de Lluís Companys', 'Passeig de Sant Joan'],
  // 'BARNA' (the city's Catalan nickname): the shared banner layout fits ~7 block letters next to the script
  archBanner: { block: 'BARNA', script: 'Costa City', band: '#da121a' },
  drawFlag: drawSenyera,
};
