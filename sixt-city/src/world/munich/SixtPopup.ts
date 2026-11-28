import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { SpawnPose } from '../GameMap';

interface PopupOptions {
  /** stand position on the pavement */
  x: number;
  z: number;
  /** the stand's front faces this heading (towards the street) */
  yaw: number;
  /** unit direction of the street */
  along: { x: number; z: number };
  /** parked fleet cars: marked bays */
  bays: SpawnPose[];
}

const SIXT_ORANGE = '#ff5f00';

function labelTexture(text: string, sub: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = SIXT_ORANGE;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = '900 112px Inter, Arial Black, sans-serif';
  ctx.fillText(text, c.width / 2, 118);
  ctx.font = '700 30px Inter, Arial, sans-serif';
  ctx.fillText(sub, c.width / 2, 166);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * SIXT pop-up rental stand on a city pavement: kiosk with illuminated sign, two flags,
 * and orange-marked parking bays around the parked fleet. Adds a collider for the kiosk.
 */
export function buildSixtPopup(physics: PhysicsWorld, o: PopupOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'SixtPopupStation';

  const orange = new THREE.MeshStandardMaterial({ color: SIXT_ORANGE, roughness: 0.45, metalness: 0.1 });
  const dark = new THREE.MeshStandardMaterial({ color: '#16181d', roughness: 0.6, metalness: 0.3 });
  const white = new THREE.MeshStandardMaterial({ color: '#f4f4f2', roughness: 0.5 });

  // --- kiosk (local frame: +z = front towards the street)
  const kiosk = new THREE.Group();
  kiosk.position.set(o.x, 0, o.z);
  kiosk.rotation.y = o.yaw;
  g.add(kiosk);

  const body = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.5, 2.2), dark);
  body.position.y = 1.25;
  body.castShadow = true;
  body.receiveShadow = true;
  kiosk.add(body);

  const counter = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.12, 0.6), white);
  counter.position.set(0, 1.05, 1.25);
  counter.castShadow = true;
  kiosk.add(counter);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.18, 3.1), orange);
  roof.position.set(0, 2.62, 0.3);
  roof.castShadow = true;
  kiosk.add(roof);

  const signMat = new THREE.MeshStandardMaterial({
    map: labelTexture('SIXT', 'RENT A CAR · MÜNCHEN'),
    emissive: new THREE.Color('#ffffff'),
    emissiveMap: labelTexture('SIXT', 'RENT A CAR · MÜNCHEN'),
    emissiveIntensity: 0.55,
    roughness: 0.4,
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.28), signMat);
  sign.position.set(0, 3.42, 1.0);
  kiosk.add(sign);
  const signBack = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.36, 0.12), orange);
  signBack.position.set(0, 3.42, 0.93);
  signBack.castShadow = true;
  kiosk.add(signBack);
  for (const sx of [-1.2, 1.2]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.1), dark);
    post.position.set(sx, 2.75, 0.93);
    kiosk.add(post);
  }

  // window strip with warm light
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 0.9),
    new THREE.MeshStandardMaterial({ color: '#ffd9b8', emissive: '#ff9a52', emissiveIntensity: 0.6 })
  );
  glow.position.set(0, 1.65, 1.11);
  kiosk.add(glow);

  // --- flags left and right of the kiosk
  const flagMat = new THREE.MeshStandardMaterial({ color: SIXT_ORANGE, side: THREE.DoubleSide, roughness: 0.7 });
  for (const side of [-1, 1]) {
    const flag = new THREE.Group();
    flag.position.set(side * 3.1, 0, 0.6);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 4.2, 8), white);
    pole.position.y = 2.1;
    pole.castShadow = true;
    flag.add(pole);
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 2.2), flagMat);
    banner.position.set(0.4, 2.85, 0);
    banner.castShadow = true;
    flag.add(banner);
    kiosk.add(flag);
  }

  // kiosk collider (rotated box)
  physics.addStaticBox(o.x, 1.25, o.z, 1.8, 1.25, 1.2, 0.6, 0.05, o.yaw);

  // --- orange bay markings around each parked car
  const lineMat = new THREE.MeshBasicMaterial({ color: SIXT_ORANGE, depthWrite: false });
  const bayW = 2.5;
  const bayL = 6.0;
  const lw = 0.22; // wide enough to stay unbroken when seen flat across the street
  for (const bay of o.bays) {
    const b = new THREE.Group();
    b.position.set(bay.x, 0.035, bay.z);
    b.rotation.y = bay.yaw;
    const parts: Array<[number, number, number, number]> = [
      [-bayW / 2, 0, lw, bayL],
      [bayW / 2, 0, lw, bayL],
      [0, -bayL / 2, bayW, lw],
      [0, bayL / 2, bayW, lw],
    ];
    for (const [px, pz, w, l] of parts) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), lineMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(px, 0, pz);
      m.renderOrder = 7;
      b.add(m);
    }
    g.add(b);
  }

  return g;
}
