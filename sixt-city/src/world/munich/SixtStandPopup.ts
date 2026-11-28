import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { SpawnPose } from '../GameMap';
import { drawBavarianLozenges, drawWeissCityScript, refreshTextureOnFontReady } from './viceCityProps';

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

function labelTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  const draw = () => {
    ctx.fillStyle = SIXT_ORANGE;
    ctx.fillRect(0, 0, c.width, c.height);
    // Dark sleek bottom ribbon with crisp Bavarian blue-white lozenges flanking left & right
    ctx.fillStyle = '#120b22';
    ctx.fillRect(0, 118, c.width, 74);
    drawBavarianLozenges(ctx, 0, 118, 78, 74, 24, 1);
    drawBavarianLozenges(ctx, c.width - 78, 118, 78, 74, 24, 1);
    ctx.fillStyle = '#2ef2ff';
    ctx.fillRect(78, 118, 3, 74);
    ctx.fillRect(c.width - 81, 118, 3, 74);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = '900 100px Inter, Arial Black, sans-serif';
    ctx.fillText(text, c.width / 2, 92);
    // "BLAU" + crisp glowing pink-white neon script "Weiß City"
    ctx.font = '900 34px Anton, Impact, "Arial Black", sans-serif';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#09060e';
    ctx.strokeText('BLAU', 130, 155);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('BLAU', 130, 155);
    drawWeissCityScript(ctx, 'Weiß City', 302, 154, 48, true);
  };
  draw();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  refreshTextureOnFontReady(`400 52px 'Mr Dafoe', 'Brush Script MT', cursive`, draw, t);
  return t;
}

/**
 * SIXT pop-up rental stand on a city pavement: kiosk with illuminated sign, two flags,
 * and orange-marked parking bays around the parked fleet. Adds a collider for the kiosk.
 */
export function buildSixtStandPopup(physics: PhysicsWorld, o: PopupOptions): THREE.Group {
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

  const signTex = labelTexture('SIXT');
  const signMat = new THREE.MeshBasicMaterial({
    map: signTex,
    color: new THREE.Color('#cfd0d6'),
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

  // Subtle neon cyan & hot-pink accent trim rails along roof canopy & counter (no bloom blowout)
  const neonCyan = new THREE.MeshStandardMaterial({ color: '#2ef2ff', emissive: '#18d8f0', emissiveIntensity: 0.85, roughness: 0.3 });
  const neonPink = new THREE.MeshStandardMaterial({ color: '#ff48b0', emissive: '#ff2f9f', emissiveIntensity: 0.85, roughness: 0.3 });
  const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.08, 3.2), neonCyan);
  roofTrim.position.set(0, 2.52, 0.3);
  kiosk.add(roofTrim);
  const counterTrim = new THREE.Mesh(new THREE.BoxGeometry(3.56, 0.07, 0.08), neonPink);
  counterTrim.position.set(0, 0.98, 1.54);
  kiosk.add(counterTrim);

  // window strip with warm sunset neon light
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 0.9),
    new THREE.MeshStandardMaterial({ color: '#ffd9e8', emissive: '#ff6ea8', emissiveIntensity: 1.05 })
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
