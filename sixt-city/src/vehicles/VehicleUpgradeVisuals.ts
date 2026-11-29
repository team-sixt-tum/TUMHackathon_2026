import * as THREE from 'three';
import { VehicleConfig } from '../types/game';
import { BuiltVehicleVisuals } from './ProceduralVehicleBuilder';
import { seatedOccupants, SeatRole } from '../character/SeatedOccupants';

/** Someone sitting in the car: a real rigged character, or the simple figure until it has loaded */
interface Occupant {
  group: THREE.Group;
  headPivot: THREE.Object3D;
  /** rigged characters: the head bone's seated rotation, which the idle look-around builds on */
  headRest?: THREE.Quaternion;
  dispose?: () => void;
}

/** the simple figure's origin is its seat cushion, this far below and behind the eye point */
const EYE_ABOVE_SEAT = new THREE.Vector3(0, 0.54, 0.04);

export interface VehicleUpgradeVisualState {
  addons: Record<string, number>;
  protectionTier: number;
  hasDriver: boolean;
}

interface SharedMaterials {
  blackLeather: THREE.MeshPhysicalMaterial;
  charcoalFabric: THREE.MeshStandardMaterial;
  redTrim: THREE.MeshStandardMaterial;
  sixtOrange: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  skinA: THREE.MeshStandardMaterial;
  skinB: THREE.MeshStandardMaterial;
  hairDark: THREE.MeshStandardMaterial;
  hairBrown: THREE.MeshStandardMaterial;
  jacketDark: THREE.MeshStandardMaterial;
  jacketTan: THREE.MeshStandardMaterial;
  shirtWhite: THREE.MeshStandardMaterial;
  sunglasses: THREE.MeshPhysicalMaterial;
  dogFur: THREE.MeshStandardMaterial;
  dogFurLight: THREE.MeshStandardMaterial;
  dogNose: THREE.MeshStandardMaterial;
  dogTongue: THREE.MeshStandardMaterial;
  skiWhite: THREE.MeshPhysicalMaterial;
  cupWhite: THREE.MeshStandardMaterial;
  euBlue: THREE.MeshStandardMaterial;
  carPlayScreen: THREE.MeshStandardMaterial;
}

let sharedMats: SharedMaterials | null = null;

function makeCarPlayTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Dark Apple CarPlay background
  ctx.fillStyle = '#0c1018';
  ctx.fillRect(0, 0, 512, 256);

  // Left CarPlay dock bar
  ctx.fillStyle = '#141a26';
  ctx.fillRect(0, 0, 74, 256);

  // Green CarPlay app tile
  ctx.fillStyle = '#1ed760';
  ctx.beginPath();
  ctx.roundRect(14, 18, 46, 46, 12);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(37, 41, 14, 0.7, Math.PI * 2 - 0.7);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(35, 34);
  ctx.lineTo(45, 41);
  ctx.lineTo(35, 48);
  ctx.closePath();
  ctx.fill();

  // Secondary dock icons (Maps blue, Music orange)
  ctx.fillStyle = '#2b8cff';
  ctx.beginPath();
  ctx.roundRect(16, 82, 42, 42, 11);
  ctx.fill();
  ctx.fillStyle = '#ff5f00';
  ctx.beginPath();
  ctx.roundRect(16, 140, 42, 42, 11);
  ctx.fill();

  // Main GPS Map card
  ctx.fillStyle = '#151e2e';
  ctx.beginPath();
  ctx.roundRect(88, 16, 260, 224, 16);
  ctx.fill();

  // Map road grid
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(100, 190);
  ctx.lineTo(336, 150);
  ctx.moveTo(135, 30);
  ctx.lineTo(190, 230);
  ctx.moveTo(255, 24);
  ctx.lineTo(295, 226);
  ctx.stroke();

  // Glowing navigation route line
  ctx.strokeStyle = '#ff6a00';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(188, 218);
  ctx.lineTo(188, 128);
  ctx.lineTo(278, 80);
  ctx.lineTo(278, 40);
  ctx.stroke();

  // Navigation arrow
  ctx.fillStyle = '#36d6ff';
  ctx.beginPath();
  ctx.moveTo(188, 178);
  ctx.lineTo(202, 206);
  ctx.lineTo(188, 198);
  ctx.lineTo(174, 206);
  ctx.closePath();
  ctx.fill();

  // Top-left nav instruction pill
  ctx.fillStyle = '#1f9d55';
  ctx.beginPath();
  ctx.roundRect(102, 28, 132, 34, 8);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 16px sans-serif';
  ctx.fillText('250m  SIXT', 114, 51);

  // Right widget: Next Turn & Music
  ctx.fillStyle = '#182132';
  ctx.beginPath();
  ctx.roundRect(360, 16, 138, 106, 16);
  ctx.fill();
  ctx.fillStyle = '#ff6a00';
  ctx.font = '700 18px sans-serif';
  ctx.fillText('MUNICH', 376, 52);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 14px sans-serif';
  ctx.fillText('CarPlay GPS', 376, 80);
  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 16px sans-serif';
  ctx.fillText('ETA 6 MIN', 376, 106);

  ctx.fillStyle = '#1c1828';
  ctx.beginPath();
  ctx.roundRect(360, 134, 138, 106, 16);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 15px sans-serif';
  ctx.fillText('SIXT RADIO', 376, 168);
  ctx.fillStyle = '#ff6a00';
  ctx.fillRect(376, 186, 104, 6);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 13px sans-serif';
  ctx.fillText('NOW PLAYING', 376, 218);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function getMaterials(): SharedMaterials {
  if (sharedMats) return sharedMats;
  const carPlayTex = makeCarPlayTexture();
  sharedMats = {
    blackLeather: new THREE.MeshPhysicalMaterial({
      color: '#1b1d22',
      roughness: 0.42,
      metalness: 0.08,
      clearcoat: 0.25,
    }),
    charcoalFabric: new THREE.MeshStandardMaterial({
      color: '#2c3038',
      roughness: 0.85,
      metalness: 0.02,
    }),
    redTrim: new THREE.MeshStandardMaterial({
      color: '#d92626',
      roughness: 0.35,
      metalness: 0.2,
    }),
    sixtOrange: new THREE.MeshStandardMaterial({
      color: '#ff5f00',
      roughness: 0.3,
      metalness: 0.18,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: '#dce2ec',
      roughness: 0.16,
      metalness: 0.92,
    }),
    darkMetal: new THREE.MeshStandardMaterial({
      color: '#232730',
      roughness: 0.35,
      metalness: 0.78,
    }),
    gold: new THREE.MeshStandardMaterial({
      color: '#f5b82e',
      roughness: 0.22,
      metalness: 0.88,
      emissive: '#4d3200',
      emissiveIntensity: 0.25,
    }),
    skinA: new THREE.MeshStandardMaterial({ color: '#e6b89c', roughness: 0.62 }),
    skinB: new THREE.MeshStandardMaterial({ color: '#d9a484', roughness: 0.62 }),
    hairDark: new THREE.MeshStandardMaterial({ color: '#1f1a17', roughness: 0.75 }),
    hairBrown: new THREE.MeshStandardMaterial({ color: '#4a3122', roughness: 0.72 }),
    jacketDark: new THREE.MeshStandardMaterial({ color: '#1b202b', roughness: 0.55, metalness: 0.08 }),
    jacketTan: new THREE.MeshStandardMaterial({ color: '#7a5136', roughness: 0.65, metalness: 0.04 }),
    shirtWhite: new THREE.MeshStandardMaterial({ color: '#e8ecf2', roughness: 0.75 }),
    sunglasses: new THREE.MeshPhysicalMaterial({
      color: '#090b10',
      roughness: 0.08,
      metalness: 0.4,
      clearcoat: 1.0,
    }),
    dogFur: new THREE.MeshStandardMaterial({ color: '#d89b48', roughness: 0.82 }),
    dogFurLight: new THREE.MeshStandardMaterial({ color: '#ecc27d', roughness: 0.84 }),
    dogNose: new THREE.MeshStandardMaterial({ color: '#1a1715', roughness: 0.28 }),
    dogTongue: new THREE.MeshStandardMaterial({ color: '#e46f85', roughness: 0.45 }),
    skiWhite: new THREE.MeshPhysicalMaterial({ color: '#f2f5fa', roughness: 0.2, clearcoat: 0.8 }),
    cupWhite: new THREE.MeshStandardMaterial({ color: '#f3f4f6', roughness: 0.55 }),
    euBlue: new THREE.MeshStandardMaterial({
      color: '#003399',
      roughness: 0.28,
      metalness: 0.25,
      emissive: '#001a55',
      emissiveIntensity: 0.35,
    }),
    carPlayScreen: new THREE.MeshStandardMaterial({
      map: carPlayTex,
      emissiveMap: carPlayTex,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.92,
      roughness: 0.12,
      metalness: 0.05,
    }),
  };
  return sharedMats;
}

/** Forward-facing child car seat (sculpted black leather + sporty red belt guides + 5-point harness) */
function buildChildSeat(): THREE.Group {
  const m = getMaterials();
  const g = new THREE.Group();
  g.name = 'Upgrade_ChildSeat';

  // Contoured base cushion
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.42), m.blackLeather);
  base.position.set(0, 0.06, 0.04);
  g.add(base);

  // Inner padded seat pad
  const pad = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.34), m.charcoalFabric);
  pad.position.set(0, 0.12, 0.05);
  g.add(pad);

  // Backrest shell
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.54, 0.11), m.blackLeather);
  back.position.set(0, 0.34, -0.14);
  back.rotation.x = -0.16;
  g.add(back);

  // Side protective wings (left + right)
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.46, 0.24), m.blackLeather);
    wing.position.set(sx * 0.20, 0.30, -0.05);
    wing.rotation.x = -0.16;
    g.add(wing);

    // Lower thigh bolster
    const bolster = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.28), m.blackLeather);
    bolster.position.set(sx * 0.20, 0.13, 0.09);
    g.add(bolster);

    // Sporty red top shoulder belt guide (matches reference!)
    const guide = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.10, 0.08), m.redTrim);
    guide.position.set(sx * 0.21, 0.55, -0.12);
    g.add(guide);

    // Harness shoulder pad
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.03), m.charcoalFabric);
    strap.position.set(sx * 0.075, 0.31, -0.06);
    strap.rotation.x = -0.16;
    strap.rotation.z = sx * -0.12;
    g.add(strap);
  }

  // Sculpted headrest cushion
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.18, 0.10), m.charcoalFabric);
  head.position.set(0, 0.52, -0.11);
  head.rotation.x = -0.16;
  g.add(head);

  // Center harness metallic buckle
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.04), m.chrome);
  buckle.position.set(0, 0.19, 0.03);
  g.add(buckle);
  const btn = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.025, 0.045), m.redTrim);
  btn.position.set(0, 0.19, 0.035);
  g.add(btn);

  return g;
}

/** Rear-facing infant baby carrier seat with arched carry handle & sun canopy */
function buildBabySeat(): THREE.Group {
  const m = getMaterials();
  const g = new THREE.Group();
  g.name = 'Upgrade_BabySeat';

  // ISOFIX base plate
  const isofix = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.07, 0.48), m.darkMetal);
  isofix.position.set(0, 0.035, 0);
  g.add(isofix);
  for (const sx of [-0.14, 0.14]) {
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.08), m.redTrim);
    clip.position.set(sx, 0.04, -0.25);
    g.add(clip);
  }

  // Rear-facing reclined baby shell (rotated 180° around Y so baby faces backward)
  const cradle = new THREE.Group();
  cradle.position.set(0, 0.16, 0.02);
  cradle.rotation.y = Math.PI;
  cradle.rotation.x = -0.32;

  const shell = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.18, 0.50), m.blackLeather);
  cradle.add(shell);

  const backShell = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.34, 0.12), m.blackLeather);
  backShell.position.set(0, 0.18, -0.20);
  cradle.add(backShell);

  const insert = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.14, 0.42), m.charcoalFabric);
  insert.position.set(0, 0.05, 0.01);
  cradle.add(insert);

  // Curved infant head-hugger pillow
  const pillow = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.035, 8, 16, Math.PI), m.charcoalFabric);
  pillow.position.set(0, 0.22, -0.12);
  cradle.add(pillow);

  // Arched carry handle over the top
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.02, 8, 22, Math.PI), m.blackLeather);
  handle.position.set(0, 0.14, -0.02);
  handle.rotation.x = 0.25;
  cradle.add(handle);

  // Retractable sun canopy hood
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.46),
    m.charcoalFabric
  );
  canopy.position.set(0, 0.24, -0.14);
  canopy.rotation.x = -0.5;
  cradle.add(canopy);

  g.add(cradle);
  return g;
}

/** Sleek backless child booster seat cushion with red belt-guide horns */
function buildBoosterSeat(): THREE.Group {
  const m = getMaterials();
  const g = new THREE.Group();
  g.name = 'Upgrade_BoosterSeat';

  const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.38), m.blackLeather);
  cushion.position.set(0, 0.06, 0.02);
  g.add(cushion);

  const topPad = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.32), m.charcoalFabric);
  topPad.position.set(0, 0.13, 0.03);
  g.add(topPad);

  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.12, 0.28), m.blackLeather);
    arm.position.set(sx * 0.20, 0.14, -0.01);
    g.add(arm);

    const horn = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.09), m.redTrim);
    horn.position.set(sx * 0.21, 0.14, 0.11);
    g.add(horn);
  }

  return g;
}

/** Simple seated figure: stands in for a driver / additional driver until the real character has loaded */
function buildSeatedPerson(style: 'driver' | 'copilot' | 'copilot2'): { group: THREE.Group; headPivot: THREE.Group } {
  const m = getMaterials();
  const g = new THREE.Group();
  g.name = `Upgrade_Person_${style}`;

  const jacketMat = style === 'copilot' ? m.jacketTan : m.jacketDark;
  const skinMat = style === 'copilot2' ? m.skinB : m.skinA;
  const hairMat = style === 'copilot' ? m.hairBrown : m.hairDark;

  // Seated thighs / hips
  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.34), m.jacketDark);
  hips.position.set(0, 0.08, 0.08);
  g.add(hips);

  // Torso (slightly reclined against seat back)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.15, 0.44, 12), jacketMat);
  torso.scale.set(1.15, 1, 0.68);
  torso.position.set(0, 0.34, -0.04);
  torso.rotation.x = -0.14;
  g.add(torso);

  // White shirt V-neck peek
  const shirt = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 0.04), m.shirtWhite);
  shirt.position.set(0, 0.44, 0.07);
  shirt.rotation.x = -0.14;
  g.add(shirt);

  // Shoulders & Arms
  for (const sx of [-1, 1]) {
    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.082, 10, 8), jacketMat);
    shoulder.position.set(sx * 0.20, 0.50, -0.05);
    g.add(shoulder);

    const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.26, 8), jacketMat);
    upperArm.position.set(sx * 0.22, 0.38, 0.02);
    upperArm.rotation.x = style === 'driver' ? 0.85 : 0.42;
    upperArm.rotation.z = sx * 0.12;
    g.add(upperArm);

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.24, 8), jacketMat);
    forearm.position.set(sx * 0.17, 0.27, style === 'driver' ? 0.22 : 0.16);
    forearm.rotation.x = style === 'driver' ? 1.32 : 1.15;
    forearm.rotation.z = sx * -0.25;
    g.add(forearm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), skinMat);
    hand.position.set(sx * 0.13, 0.26, style === 'driver' ? 0.34 : 0.26);
    g.add(hand);
  }

  // Neck + Head pivot (gently animates!)
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.57, -0.05);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.06, 0.09, 10), skinMat);
  neck.position.set(0, 0.03, 0);
  headPivot.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), skinMat);
  head.scale.set(0.92, 1.08, 0.98);
  head.position.set(0, 0.14, 0.01);
  headPivot.add(head);

  // Styled hair cap
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat
  );
  hair.scale.set(0.95, 1.05, 1.02);
  hair.position.set(0, 0.155, -0.005);
  hair.rotation.x = -0.22;
  headPivot.add(hair);

  // Sleek aviator sunglasses
  for (const sx of [-0.042, 0.042]) {
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.032, 0.02), m.sunglasses);
    lens.position.set(sx, 0.15, 0.105);
    headPivot.add(lens);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.01, 0.015), m.gold);
  bridge.position.set(0, 0.158, 0.11);
  headPivot.add(bridge);

  g.add(headPivot);
  return { group: g, headPivot };
}

/** Cute seated 3D Golden Retriever wearing a bright SIXT-orange collar */
function buildPetDog(): { group: THREE.Group; headPivot: THREE.Group } {
  const m = getMaterials();
  const g = new THREE.Group();
  g.name = 'Upgrade_PetDog';

  // Seated body
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.30, 12), m.dogFur);
  body.position.set(0, 0.18, -0.02);
  body.rotation.x = 0.15;
  g.add(body);

  // Fluffy chest patch
  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.10, 10, 10), m.dogFurLight);
  chest.position.set(0, 0.22, 0.07);
  g.add(chest);

  // Front paws
  for (const sx of [-0.07, 0.07]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.03, 0.20, 8), m.dogFur);
    leg.position.set(sx, 0.10, 0.10);
    g.add(leg);
    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), m.dogFurLight);
    paw.scale.set(1, 0.6, 1.3);
    paw.position.set(sx, 0.025, 0.12);
    g.add(paw);
  }

  // Wagging tail
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.036, 0.20, 8), m.dogFur);
  tail.position.set(0, 0.11, -0.17);
  tail.rotation.x = -0.85;
  g.add(tail);

  // Bright SIXT-orange collar + gold tag
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.022, 8, 16), m.sixtOrange);
  collar.position.set(0, 0.31, 0.03);
  collar.rotation.x = Math.PI * 0.45;
  g.add(collar);
  const tag = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.008, 10), m.gold);
  tag.position.set(0, 0.28, 0.125);
  tag.rotation.x = Math.PI * 0.5;
  g.add(tag);

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.35, 0.04);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), m.dogFur);
  cranium.position.set(0, 0.05, 0);
  headPivot.add(cranium);

  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.065, 0.11), m.dogFurLight);
  snout.position.set(0, 0.02, 0.10);
  headPivot.add(snout);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), m.dogNose);
  nose.position.set(0, 0.04, 0.155);
  headPivot.add(nose);

  const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.045, 0.016), m.dogTongue);
  tongue.position.set(0, -0.02, 0.13);
  tongue.rotation.x = 0.25;
  headPivot.add(tongue);

  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.017, 8, 8), m.dogNose);
    eye.position.set(sx * 0.048, 0.075, 0.092);
    headPivot.add(eye);

    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.12, 0.075), m.dogFur);
    ear.position.set(sx * 0.105, 0.03, -0.01);
    ear.rotation.z = sx * 0.22;
    headPivot.add(ear);
  }

  g.add(headPivot);
  return { group: g, headPivot };
}

/** Glowing 3D Apple CarPlay & GPS touchscreen mounted on the center dashboard */
function buildCarPlayDisplay(): THREE.Group {
  const m = getMaterials();
  const g = new THREE.Group();
  g.name = 'Upgrade_GPS_CarPlay';

  // Pedestal mount
  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.022, 0.07, 8), m.darkMetal);
  stand.position.set(0, -0.085, -0.01);
  g.add(stand);

  // Sleek metallic tablet frame
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.145, 0.016), m.darkMetal);
  g.add(frame);

  // Glowing Apple CarPlay + Munich navigation screen facing driver (-Z)
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.252, 0.128), m.carPlayScreen);
  screen.position.set(0, 0, -0.009);
  screen.rotation.y = Math.PI;
  g.add(screen);

  // Back side subtle chrome trim (visible through front windshield!)
  const backLogo = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.018, 0.004), m.sixtOrange);
  backLogo.position.set(0, 0, 0.01);
  g.add(backLogo);

  return g;
}

/** Sleek roof crossbars + 2 pairs of alpine skis with curved tips & bindings */
function buildSkiRack(roofWidth: number): THREE.Group {
  const m = getMaterials();
  const g = new THREE.Group();
  g.name = 'Upgrade_SkiRack';

  const barW = Math.min(1.26, Math.max(0.92, roofWidth * 0.64));
  for (const bz of [-0.40, 0.40]) {
    // Brushed aluminum crossbar
    const bar = new THREE.Mesh(new THREE.BoxGeometry(barW, 0.034, 0.065), m.chrome);
    bar.position.set(0, 0.08, bz);
    g.add(bar);

    // Clamp jaws
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(barW * 0.78, 0.048, 0.075), m.darkMetal);
    clamp.position.set(0, 0.115, bz);
    g.add(clamp);

    // Roof feet
    for (const sx of [-1, 1]) {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.085, 0.09), m.darkMetal);
      foot.position.set(sx * (barW * 0.46), 0.04, bz);
      g.add(foot);
    }
  }

  // Two pairs of modern alpine skis (4 skis)
  const skiXs = [-0.26, -0.12, 0.12, 0.26];
  for (let i = 0; i < skiXs.length; i++) {
    const sx = skiXs[i];
    const ski = new THREE.Group();
    ski.position.set(sx, 0.155, 0);

    const plank = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.018, 1.62), i < 2 ? m.skiWhite : m.darkMetal);
    ski.add(plank);

    // SIXT orange racing stripe
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.021, 1.15), m.sixtOrange);
    ski.add(stripe);

    // Upturned front ski tip
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.016, 0.22), m.sixtOrange);
    tip.position.set(0, 0.045, 0.89);
    tip.rotation.x = -0.44;
    ski.add(tip);

    // Metallic ski binding
    const binding = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.05, 0.22), m.darkMetal);
    binding.position.set(0, 0.032, -0.08);
    ski.add(binding);

    g.add(ski);
  }

  return g;
}

/**
 * Cockpit-only ski fronts: the roof skis can't really be seen from the driver's seat, so the tips
 * are placed right behind the top edge of the windshield (`anchorY/anchorZ` = just under the
 * driver's sightline over the windshield header), poking out a little into the view.
 */
function buildCockpitSkiTips(anchorY: number, anchorZ: number): THREE.Group {
  const m = getMaterials();
  const g = new THREE.Group();
  g.name = 'Upgrade_SkiTipsCockpit';
  const skiXs = [-0.26, -0.12, 0.12, 0.26];
  for (let i = 0; i < skiXs.length; i++) {
    const ski = new THREE.Group();
    ski.position.set(skiXs[i], anchorY, anchorZ);
    // plank running back over the roof, rising slightly so it disappears behind the header
    const plank = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.018, 0.6), i < 2 ? m.skiWhite : m.darkMetal);
    plank.position.set(0, 0.02, -0.3);
    plank.rotation.x = 0.07;
    ski.add(plank);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.021, 0.5), m.sixtOrange);
    stripe.position.copy(plank.position);
    stripe.position.z -= 0.08;
    stripe.rotation.x = 0.07;
    ski.add(stripe);
    // upturned front tip
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.016, 0.2), m.sixtOrange);
    tip.position.set(0, 0.04, 0.085);
    tip.rotation.x = -0.44;
    ski.add(tip);
    g.add(ski);
  }
  g.traverse((o) => {
    o.castShadow = false;
    o.receiveShadow = false;
  });
  return g;
}

/** Metallic steel diamond snow chains mounted directly onto each wheel node */
function buildWheelSnowChain(radius: number, width: number): THREE.Group {
  const m = getMaterials();
  const g = new THREE.Group();
  g.name = 'Upgrade_SnowChain';

  const r = radius * 1.022;
  const halfW = width * 0.44;

  // Inner & outer steel tensioner rings (wheel axis is X)
  for (const sx of [-1, 1]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.82, 0.012, 6, 24), m.chrome);
    ring.rotation.y = Math.PI * 0.5;
    ring.position.x = sx * halfW;
    g.add(ring);
  }

  // Diagonal criss-cross tread chains around the circumference
  const segments = 10;
  const linkGeo = new THREE.CylinderGeometry(0.010, 0.010, width * 0.94, 5);
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const link = new THREE.Mesh(linkGeo, m.chrome);
    link.position.set(0, Math.cos(a) * r, Math.sin(a) * r);
    link.rotation.z = Math.PI * 0.5;
    link.rotation.y = (i % 2 === 0 ? 1 : -1) * 0.32;
    g.add(link);
  }

  return g;
}

/** Takeaway coffee cup for Interior Damage Protection + Mirror VIP / EU hangtags */
function buildInteriorCup(): THREE.Group {
  const m = getMaterials();
  const g = new THREE.Group();
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.030, 0.13, 12), m.cupWhite);
  cup.position.y = 0.065;
  g.add(cup);
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.035, 0.055, 12), m.sixtOrange);
  sleeve.position.y = 0.065;
  g.add(sleeve);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.044, 0.018, 12), m.blackLeather);
  lid.position.y = 0.138;
  g.add(lid);
  return g;
}

function buildMirrorPass(color: 'gold' | 'eu'): THREE.Group {
  const m = getMaterials();
  const g = new THREE.Group();
  const string = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.08, 6), m.darkMetal);
  string.position.y = -0.04;
  g.add(string);
  const card = new THREE.Mesh(
    new THREE.BoxGeometry(0.075, 0.105, 0.006),
    color === 'gold' ? m.gold : m.euBlue
  );
  card.position.y = -0.12;
  g.add(card);
  const accent = new THREE.Mesh(
    new THREE.BoxGeometry(0.052, 0.022, 0.008),
    color === 'gold' ? m.sixtOrange : m.gold
  );
  accent.position.y = -0.11;
  g.add(accent);
  return g;
}

/**
 * Renders real 3D models of equipped SIXT upgrades directly inside & onto any fleet vehicle:
 * - The player's character behind the wheel while driving, and the additional driver (a woman) beside them
 * - Baby seat / Child seat / Booster seat mounted in the rear seats
 * - Golden Retriever dog sitting on the seat looking out the window
 * - Glowing Apple CarPlay / GPS widescreen on the center dashboard
 * - Aluminum ski rack + alpine skis on the roof (or trunk on roadsters)
 * - Rotating steel snow chains wrapped around all 4 wheels
 * - Priority VIP / Cross-Border mirror passes & coffee cup for interior protection
 */
export class VehicleUpgradeVisuals {
  private readonly config: VehicleConfig;
  private readonly visuals: BuiltVehicleVisuals;
  private readonly root = new THREE.Group();

  /** Container of the add-on models (animated and changing: never baked into a parked car) */
  public get object(): THREE.Object3D {
    return this.root;
  }
  private readonly wheelChains: THREE.Group[] = [];

  private driverObj: Occupant | null = null;
  private copilotObj: Occupant | null = null;
  private copilot2Obj: Occupant | null = null;
  private petObj: { group: THREE.Group; headPivot: THREE.Group } | null = null;

  private readonly seatSlots: Array<{ pos: THREE.Vector3; rotY: number }> = [];
  private readonly frontPassengerPos: THREE.Vector3;
  private readonly driverPos: THREE.Vector3;
  private readonly dashGpsPos: THREE.Vector3;
  private readonly roofPos: THREE.Vector3;
  private readonly mirrorPos: THREE.Vector3;
  private readonly cupPos: THREE.Vector3;
  private readonly roofWidth: number;

  private lastSignature = '';
  private hideDriverForCockpit = false;
  /** off in third-person scenes (outro): the roof skis are visible there, the cockpit tips would double them */
  private cockpitSkiTipsAllowed = true;
  private hasDriver = false;
  private skiTips: THREE.Group | null = null;
  /** chassis-space point just under the driver's sightline over the windshield header (lazy) */
  private skiTipAnchor: THREE.Vector2 | null | undefined = undefined;
  private animTime = 0;
  private readonly lookEuler = new THREE.Euler();
  private readonly lookQuat = new THREE.Quaternion();

  constructor(config: VehicleConfig, visuals: BuiltVehicleVisuals) {
    this.config = config;
    this.visuals = visuals;
    this.root.name = `VehicleUpgrades_${config.id}`;
    this.visuals.chassisMesh.add(this.root);

    // Measure local roof height cleanly from the vehicle's actual chassis geometry
    this.visuals.chassisMesh.updateMatrixWorld(true);
    const invChassis = new THREE.Matrix4().copy(this.visuals.chassisMesh.matrixWorld).invert();
    const box = new THREE.Box3();
    const tempBox = new THREE.Box3();
    this.visuals.chassisMesh.traverse((o) => {
      if (o instanceof THREE.Mesh && o !== this.visuals.shadowProxy && o.geometry) {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        if (o.geometry.boundingBox) {
          tempBox.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).applyMatrix4(invChassis);
          box.union(tempBox);
        }
      }
    });

    const [cw, ch, cl] = config.chassisDimensions;
    const measuredTopY = Number.isFinite(box.max.y) ? box.max.y : ch * 0.9;
    this.roofWidth = Number.isFinite(box.max.x - box.min.x) ? box.max.x - box.min.x : cw;

    const [ex, ey, ez] = config.cockpitEyeOffset;
    const seatBaseY = ey - 0.54;

    this.driverPos = new THREE.Vector3(ex, seatBaseY, ez - 0.04);
    this.frontPassengerPos = new THREE.Vector3(-ex, seatBaseY, ez - 0.04);
    this.dashGpsPos = new THREE.Vector3(0, ey - 0.13, ez + 0.42);
    this.mirrorPos = new THREE.Vector3(0, ey + 0.14, ez + 0.34);
    this.cupPos = new THREE.Vector3(0, seatBaseY + 0.12, ez + 0.18);

    // Roof rack sits flush on roof top (or trunk deck on open-top roadsters)
    if (config.bodyStyle === 'roadster') {
      this.roofPos = new THREE.Vector3(0, ey - 0.02, -cl * 0.32);
    } else {
      // the bounding box top can sit well above the roof (hidden or stray parts in some models,
      // e.g. the BMW X5): feel for the real roof surface where the rack's feet stand
      const roofY = this.measureRoofSurface(ez - 0.18, measuredTopY, invChassis);
      this.roofPos = new THREE.Vector3(0, (roofY ?? measuredTopY) - 0.02, ez - 0.18);
    }

    // Rear seat slots (fall back to front passenger seat on 2-seat roadsters)
    if (config.specs.seats >= 4) {
      this.seatSlots.push(
        { pos: new THREE.Vector3(-ex * 0.90, seatBaseY + 0.01, ez - 0.72), rotY: 0 },
        { pos: new THREE.Vector3(ex * 0.90, seatBaseY + 0.01, ez - 0.72), rotY: 0 },
        { pos: new THREE.Vector3(0, seatBaseY + 0.01, ez - 0.72), rotY: 0 }
      );
    } else {
      this.seatSlots.push({ pos: this.frontPassengerPos.clone(), rotY: 0 });
    }
  }

  /**
   * Highest visible body surface under the ski rack's feet (chassis space), found by casting rays
   * straight down onto the car. Null when nothing is hit.
   */
  private measureRoofSurface(centerZ: number, topY: number, invChassis: THREE.Matrix4): number | null {
    const chassis = this.visuals.chassisMesh;
    const shown = (o: THREE.Object3D): boolean => {
      for (let p: THREE.Object3D | null = o; p && p !== chassis; p = p.parent) {
        if (!p.visible || p === this.visuals.shadowProxy) return false;
      }
      return true;
    };
    const meshes: THREE.Mesh[] = [];
    chassis.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry && shown(o)) meshes.push(o);
    });
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0).transformDirection(chassis.matrixWorld);
    const origin = new THREE.Vector3();
    const local = new THREE.Vector3();
    const barHalf = Math.min(1.26, Math.max(0.92, this.roofWidth * 0.64)) * 0.46;
    let best: number | null = null;
    for (const dz of [-0.4, 0.4]) {
      for (const x of [-barHalf, 0, barHalf]) {
        origin.set(x, topY + 1, centerZ + dz).applyMatrix4(chassis.matrixWorld);
        ray.set(origin, down);
        const hit = ray.intersectObjects(meshes, false)[0];
        if (!hit) continue;
        const y = local.copy(hit.point).applyMatrix4(invChassis).y;
        if (best === null || y > best) best = y;
      }
    }
    return best;
  }

  public setHideDriverForCockpit(hide: boolean): void {
    this.hideDriverForCockpit = hide;
    if (this.driverObj) this.driverObj.group.visible = !hide;
    this.updateSkiTipsVisibility();
  }

  public setCockpitSkiTipsAllowed(allowed: boolean): void {
    this.cockpitSkiTipsAllowed = allowed;
    this.updateSkiTipsVisibility();
  }

  private updateSkiTipsVisibility(): void {
    if (this.skiTips) this.skiTips.visible = this.cockpitSkiTipsAllowed && this.hideDriverForCockpit && this.hasDriver;
  }

  /**
   * Where the windshield header cuts off the driver's straight-ahead view: the lowest opaque
   * point above the eye in front of the driver (the rear-view mirror in the middle is ignored).
   * The ski tips go 14 cm further out, 3.5 cm under that sightline.
   */
  private findSkiTipAnchor(): THREE.Vector2 | null {
    const [ex, ey, ez] = this.config.cockpitEyeOffset;
    const chassis = this.visuals.chassisMesh;
    chassis.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(chassis.matrixWorld).invert();
    const toLocal = new THREE.Matrix4();
    const v = new THREE.Vector3();
    let best = Infinity;
    let hy = 0;
    let hz = 0;
    const isGlass = (mm: THREE.Material) =>
      /glass|window|windscreen|windshield/i.test(mm.name || '') || (mm.transparent && mm.opacity < 0.85);
    const visit = (o: THREE.Object3D): void => {
      if (o === this.root || o === this.visuals.shadowProxy || o.name === 'CabinInstruments' || o.name === 'DashboardItemDriveNavi') return;
      if (o instanceof THREE.Mesh && o.geometry) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const pos = o.geometry.attributes.position as THREE.BufferAttribute | undefined;
        if (pos && !mats.every(isGlass)) {
          toLocal.multiplyMatrices(inv, o.matrixWorld);
          for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(toLocal);
            if (Math.abs(v.x - ex) > 0.06 || Math.abs(v.x) < 0.16) continue;
            const dy = v.y - ey;
            const dz = v.z - ez;
            if (dy < 0.05 || dz < 0.05 || dz > 1.6) continue;
            const el = Math.atan2(dy, dz);
            if (el < best) {
              best = el;
              hy = v.y;
              hz = v.z;
            }
          }
        }
      }
      for (const c of o.children) visit(c);
    };
    visit(chassis);
    if (!Number.isFinite(best)) return null;
    const z = hz + 0.14;
    const y = ey + (hy - ey) * ((z - ez) / (hz - ez)) - 0.035;
    return new THREE.Vector2(y, z);
  }

  /**
   * Door-mirror renders in the cockpit view: the (otherwise hidden) driver shows up as a real
   * reflection, head turned the way the player looks (yaw: + = left/+X, pitch: + = down, chassis
   * space). `on = false` restores the cockpit state.
   */
  public setDriverReflection(on: boolean, yaw = 0, pitch = 0): void {
    const d = this.driverObj;
    if (!d) return;
    d.group.visible = on || !this.hideDriverForCockpit;
    const y = on ? THREE.MathUtils.clamp(yaw, -1.3, 1.3) : 0;
    const p = on ? THREE.MathUtils.clamp(pitch, -0.5, 0.6) : 0;
    if (d.headRest) {
      d.headPivot.quaternion.copy(d.headRest).multiply(this.lookQuat.setFromEuler(this.lookEuler.set(p, y, 0)));
    } else {
      d.headPivot.rotation.set(p, y, 0);
    }
    // the mirror pass skips the scene-wide matrix update: refresh the driver (and the head bones)
    if (on) d.group.updateMatrixWorld(true);
  }

  /**
   * Seats a person with their eyes at `eye` (chassis space): the player's character as the
   * driver, the woman as an additional driver; the simple figure stands in while a model loads.
   */
  private seatPerson(role: SeatRole, fallbackStyle: 'driver' | 'copilot' | 'copilot2', eye: THREE.Vector3): Occupant | null {
    const real = seatedOccupants.create(role);
    // the additional driver is always the woman: until her model is in the seat stays empty
    // (no stand-in figure that swaps to a different person a moment later)
    if (!real && role === 'passenger' && !seatedOccupants.passengerFailed) return null;
    let occupant: Occupant;
    if (real?.head) {
      occupant = { group: real.group, headPivot: real.head, headRest: real.headRest, dispose: real.dispose };
      occupant.group.position.copy(eye);
    } else {
      real?.dispose();
      occupant = buildSeatedPerson(fallbackStyle);
      occupant.group.position.copy(eye).sub(EYE_ABOVE_SEAT);
    }
    this.root.add(occupant.group);
    return occupant;
  }

  public sync(state: VehicleUpgradeVisualState): void {
    // the model version is part of the signature: a figure is swapped for the real character once it is in
    const sig = `${JSON.stringify(state)}|${seatedOccupants.version}`;
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;
    this.rebuild(state);
  }

  private clear(): void {
    this.driverObj?.dispose?.();
    this.copilotObj?.dispose?.();
    this.copilot2Obj?.dispose?.();
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    for (const c of this.wheelChains) {
      c.parent?.remove(c);
    }
    this.wheelChains.length = 0;
    this.driverObj = null;
    this.copilotObj = null;
    this.copilot2Obj = null;
    this.petObj = null;
    this.skiTips = null;
  }

  private rebuild(state: VehicleUpgradeVisualState): void {
    this.clear();
    const addons = state.addons;
    const adQty = addons.AD ?? 0;
    this.hasDriver = state.hasDriver;

    // The player's character sits behind the wheel only while the car is being driven:
    // once the player gets out, the driver's seat is empty
    if (state.hasDriver) {
      this.driverObj = this.seatPerson('driver', 'driver', this.driverPos.clone().add(EYE_ABOVE_SEAT))!;
      this.driverObj.group.visible = !this.hideDriverForCockpit;
    }

    // Track used rear seat slots so Baby Seat, Child Seat, Booster, Pet & 2nd Extra Driver never overlap
    let nextSlot = 0;
    const takeSlot = (): THREE.Vector3 | null => {
      if (nextSlot < this.seatSlots.length) {
        return this.seatSlots[nextSlot++].pos.clone();
      }
      return null;
    };

    // Additional Driver (AD): co-driver sits right next to the main driver in front passenger seat!
    if (adQty >= 1) {
      this.copilotObj = this.seatPerson('passenger', 'copilot', this.frontPassengerPos.clone().add(EYE_ABOVE_SEAT));
      // On 2-seaters, front passenger slot is now occupied
      if (this.config.specs.seats < 4) nextSlot = 1;
    }
    if (adQty >= 2) {
      const slot = takeSlot();
      if (slot) {
        this.copilot2Obj = this.seatPerson('passenger', 'copilot2', slot.add(EYE_ABOVE_SEAT));
      }
    }

    // Car Seats: Baby seat (BS), Child seat (CS), Booster seat (BO)
    const bsQty = Math.min(3, addons.BS ?? 0);
    for (let i = 0; i < bsQty; i++) {
      const slot = takeSlot();
      if (!slot) break;
      const seat = buildBabySeat();
      seat.position.copy(slot);
      this.root.add(seat);
    }

    const csQty = Math.min(3, addons.CS ?? 0);
    for (let i = 0; i < csQty; i++) {
      const slot = takeSlot();
      if (!slot) break;
      const seat = buildChildSeat();
      seat.position.copy(slot);
      this.root.add(seat);
    }

    const boQty = Math.min(3, addons.BO ?? 0);
    for (let i = 0; i < boQty; i++) {
      const slot = takeSlot();
      if (!slot) break;
      const seat = buildBoosterSeat();
      seat.position.copy(slot);
      this.root.add(seat);
    }

    // Pet Travel Pass (VB): Golden Retriever sitting in the next free seat (or center rear)
    if ((addons.VB ?? 0) > 0) {
      const slot = takeSlot() ?? new THREE.Vector3(0, this.driverPos.y + 0.04, this.driverPos.z - 0.65);
      this.petObj = buildPetDog();
      this.petObj.group.position.copy(slot);
      this.root.add(this.petObj.group);
    }

    // GPS & Apple CarPlay (NG): upgrades the built-in live Dashboard Navi badge (no overlapping second screen)
    void buildCarPlayDisplay;
    void this.dashGpsPos;

    // Ski Rack (SR): brushed aluminum crossbars + 2 pairs of skis on the roof
    if ((addons.SR ?? 0) > 0) {
      const rack = buildSkiRack(this.roofWidth);
      rack.position.copy(this.roofPos);
      if (this.config.bodyStyle === 'roadster') {
        rack.scale.setScalar(0.76);
      } else {
        // the tips over the windshield, for the cockpit view only
        if (this.skiTipAnchor === undefined) this.skiTipAnchor = this.findSkiTipAnchor();
        if (this.skiTipAnchor) {
          this.skiTips = buildCockpitSkiTips(this.skiTipAnchor.x, this.skiTipAnchor.y);
          this.root.add(this.skiTips);
          this.updateSkiTipsVisibility();
        }
      }
      this.root.add(rack);
    }

    // Snow Chains (SC): real metallic chains rotating on all 4 wheels!
    if ((addons.SC ?? 0) > 0) {
      const { wheelRadius, wheelWidth } = this.config.physics;
      for (const wheelNode of this.visuals.wheelNodes) {
        const chain = buildWheelSnowChain(wheelRadius, wheelWidth);
        wheelNode.add(chain);
        this.wheelChains.push(chain);
      }
    }

    // Interior Protection (BQ): coffee cup in console
    if ((addons.BQ ?? 0) > 0) {
      const cup = buildInteriorCup();
      cup.position.copy(this.cupPos);
      this.root.add(cup);
    }

    // Hanging rearview-mirror passes disabled to keep the cockpit windshield view completely unobstructed
    void buildMirrorPass;
    void this.mirrorPos;
  }

  /** Subtle alive animations for the co-driver & Golden Retriever while cruising/showroom */
  public update(dt: number): void {
    this.animTime += dt;
    const look = (o: Occupant | null, yaw: number, pitch: number) => {
      if (!o) return;
      if (o.headRest) {
        o.headPivot.quaternion.copy(o.headRest).multiply(this.lookQuat.setFromEuler(this.lookEuler.set(pitch, yaw, 0)));
      } else {
        o.headPivot.rotation.set(pitch, yaw, 0);
      }
    };
    look(this.copilotObj, Math.sin(this.animTime * 0.85) * 0.24, Math.sin(this.animTime * 1.4) * 0.04);
    look(this.copilot2Obj, Math.sin(this.animTime * 0.7 + 1.5) * 0.22, 0);
    if (this.petObj) {
      this.petObj.headPivot.rotation.z = Math.sin(this.animTime * 1.8) * 0.14;
      this.petObj.headPivot.rotation.y = Math.sin(this.animTime * 1.1) * 0.26;
    }
  }

  public dispose(): void {
    this.clear();
    this.root.parent?.remove(this.root);
  }
}
