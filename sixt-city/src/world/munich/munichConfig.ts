import type { CityConfig, BuildingOverride } from './cityConfig';
import { buildMunichLandmarks, REPLACED_BUILDING_IDS, SIEGESTOR } from './munichLandmarks';

/** Architectural realism fixes for prominent Munich OSM buildings (missing heights, wrong roof colors/shapes) */
const MUNICH_BUILDING_OVERRIDES: Record<number, BuildingOverride> = {
  // Frauenkirche twin onion domes ("Welsche Hauben") in verdigris copper
  222512591: { c: '#a85d44', rc: '#568e7a', rs: 'onion', rh: 15 },
  222512592: { c: '#a85d44', rc: '#568e7a', rs: 'onion', rh: 15 },
  // St. Ludwig flanking symmetrical pavilions (Pfarrhaus south & north pavilion) matching bright Kelheim limestone
  34103818: { c: '#eee9dc', rc: '#a44b34', rs: 'hipped' },
  34103841: { c: '#eee9dc', rc: '#a44b34', rs: 'hipped' },
  // Bayerische Staatsbibliothek: iconic two-tone (buff stone base + terracotta brick upper) & real 24 m height
  366884: { c: '#9b5642', rc: '#8c4332', h: 24 },
  // LMU Hauptgebäude & Georgianum (exact 3-story ~20.5m horizontal Gärtner Rundbogenstil + bright terracotta roofs)
  17973243: { c: '#ede6d6', rc: '#a9472f', rs: 'hipped', h: 20.5, rh: 4.0 },
  17973432: { c: '#ede6d6', rc: '#a9472f', rs: 'hipped', h: 20.5, rh: 4.0 },
  17973028: { c: '#ede6d6', rc: '#a9472f', rs: 'hipped', h: 20.5, rh: 4.0 },
  17974115: { c: '#ede6d6', rc: '#a9472f', rs: 'hipped', h: 20.5, rh: 4.0 },
  17970872: { c: '#ebe4d4', rc: '#a9472f', rs: 'hipped', h: 20.5, rh: 4.0 },
  17970443: { c: '#ebe4d4', rc: '#a9472f', rs: 'hipped', h: 20.5, rh: 4.0 },
  // LMU Lichthof glass dome lowered to sit cleanly on the 3-story main building
  1539847836: { c: '#e8e2d4', rc: '#6a8794', rs: 'dome', h: 22.5, rh: 4.5 },
  // Hofgartenarkaden & Residenz Odeonsplatz wings
  286825221: { c: '#e7d7b6', rc: '#9c4b36' },
  497660428: { c: '#dfd0ab', rc: '#9a4a36' },
  497660430: { c: '#dfd0ab', rc: '#9a4a36' },
  497660431: { c: '#dfd0ab', rc: '#9a4a36' },
  497660432: { c: '#dfd0ab', rc: '#5b937e' },
  497660433: { c: '#dfd0ab', rc: '#9a4a36' },
  497660442: { c: '#dfd0ab', rc: '#9a4a36' },
  497665587: { c: '#dfd0ab', rc: '#9a4a36' },
  // Kriegerdenkmal im Hofgarten (sunken limestone crypt, not an 18.4 m tower!)
  918347239: { c: '#d8d0c0', rs: 'flat', h: 2.6 },
};

/** LMU Hauptgebäude & symmetrical Georgianum wings (get the dedicated 3-story LMU Bifora facade shader) */
const LMU_COMPLEX_IDS = [17973243, 17973432, 17973028, 17974115, 17970872, 17970443];

const facadeKinds: Record<number, number> = { 366884: 7 }; // Bayerische Staatsbibliothek two-tone Rundbogenstil
for (const id of LMU_COMPLEX_IDS) facadeKinds[id] = 8; // exact 3-story LMU Hauptgebäude / Georgianum Bifora

/**
 * Playable area: Ludwigstraße from the Siegestor and the university (Geschwister-Scholl-Platz)
 * down to Odeonsplatz and the Altstadt (Stachus, Frauenkirche, Marienplatz, Isartor), with the
 * SIXT station on Ludwigstraße. Everything beyond is a non-collidable backdrop fading into haze.
 */
export const MUNICH_CONFIG: CityConfig = {
  id: 'munich',
  dataUrl: '/data/munich.json',
  cityName: 'Munich',
  groupName: 'MunichAltstadt',
  preparingLabel: 'Preparing the Altstadt',
  play: { minX: -1235, maxX: 375, minZ: -1330, maxZ: 560 },
  backdrop: 340,
  // SIXT pop-up station and the fleet: Odeonsplatz, right between Bazargebäude & Reiterstandbild König Ludwig I.
  sixtStreet: 'Odeonsplatz',
  sixtNear: { x: -202, z: -286 },
  sixtLabel: 'SIXT Ludwigstraße',
  itemDriveStreet: 'Ludwigstraße',
  runMinWidth: 15,
  driveDir: { x: 0, z: -1 },
  // Fixed Item Drive along Ludwigstraße: Start Gate at Rheinbergerstraße -> End Gate right between the two LMU fountains
  itemDriveStart: { x: -116.4, z: -558.6 },
  itemDriveEnd: { x: 42.3, z: -1067.2, width: 14.2, dx: 0.3, dz: -0.954 },
  finishGate: SIEGESTOR,
  finishGateName: 'Siegestor',
  gateLeadIn: 58,
  runLoops: ['Geschwister-Scholl-Platz', 'Professor-Huber-Platz'],
  driveOffMinWidth: 14,
  overrides: MUNICH_BUILDING_OVERRIDES,
  facadeKinds,
  replacedBuildingIds: REPLACED_BUILDING_IDS,
  // Street View-verified Ludwigstraße architectural corridor (Odeonsplatz -> Siegestor):
  // South (s < 340m): Leo von Klenze Renaissance palais (pale cream/ochre, rusticated base, slate/muted roofs)
  // Mid/North (s >= 340m): Friedrich von Gärtner Rundbogenstil (ivory/sand/terracotta, round arches, clay roofs)
  facadeZone(b, cx, cz) {
    if (facadeKinds[b.i] === 8) return 'gaertner';
    const ludS = (cx + 210) * 0.295 + (cz + 250) * -0.955;
    const ludLat = (cx + 210) * 0.955 + (cz + 250) * 0.295;
    const maxLudLat = ludS >= 700 && ludS <= 980 ? 115 : 78;
    if (!(ludS >= -15 && ludS <= 1045 && Math.abs(ludLat) <= maxLudLat) || b.i === 124731776) return null;
    return ludS < 340 ? 'klenze' : 'gaertner';
  },
  district(x, z) {
    if (x > 690) return 'Au-Haidhausen';
    if (z < -480 && x > 60) return z < -700 && x > 330 ? 'Englischer Garten' : 'Maxvorstadt · Schwabing';
    if (z < -330 && x < 60) return 'Maxvorstadt';
    if (x > 330 && z < 420) return z < -200 ? 'Englischer Garten · Lehel' : 'Lehel';
    if (z > 560) return x < -480 ? 'Ludwigsvorstadt' : 'Isarvorstadt';
    return 'Altstadt';
  },
  buildLandmarks: buildMunichLandmarks,
  stickerStreets: new Set(['Ludwigstraße', 'Odeonsplatz', 'Leopoldstraße']),
  // Thin out the overly dense 14-tree OSM grove just north of the SIXT parking lot at Odeonsplatz
  treeThinZones: [{ minX: -230, maxX: -205, minZ: -348, maxZ: -325, minSpacing: 9.0 }],
  // Plant an airy mix of palms & leafy trees on the bare lawns beside the SIXT lot / King Ludwig I. monument
  extraTrees: [
    // Northern lawn beside the SIXT parking lot & promenade flag
    { x: -219.5, z: -315.5, kind: 'palm' },
    { x: -229.0, z: -315.5, kind: 'tree' },
    { x: -221.5, z: -306.5, kind: 'tree' },
    { x: -232.0, z: -306.5, kind: 'palm' },
    // Southern lawn flanking the King Ludwig I. monument
    { x: -231.0, z: -280.5, kind: 'palm' },
    { x: -240.5, z: -279.0, kind: 'tree' },
    { x: -231.5, z: -271.5, kind: 'tree' },
    { x: -240.0, z: -271.5, kind: 'palm' },
    // Matching southern Odeonsplatz lawn across the loop road
    { x: -238.5, z: -248.5, kind: 'palm' },
    { x: -248.5, z: -251.5, kind: 'tree' },
    { x: -243.5, z: -256.0, kind: 'tree' },
  ],
};
