import * as THREE from 'three';
import { inBox } from '../munich/crop';
import { canvasTexture, Flat, Ring, speckle } from '../munich/geometry';
import { Box } from '../munich/types';
import { AeroData } from './types';

/**
 * Airside surfaces of Son Sant Joan: concrete aprons with slab joints, asphalt taxiways and the
 * runways, plus their paint: yellow taxi centre lines and stand lead-ins, runway centre-line
 * dashes, edge lines, threshold "piano keys", aiming points and touchdown-zone bars.
 */
export function buildAirfieldSurfaces(aero: AeroData, view: Box): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Airfield';

  const concreteTex = canvasTexture(512, (ctx, s) => {
    speckle(ctx, s, '#cfcbc3', 22, 9000, 1.6);
    // 7.5 m concrete slabs with dark joint sealant (texture tile = 15 m)
    ctx.strokeStyle = 'rgba(70, 66, 60, 0.45)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 2; i++) {
      const p = (i * s) / 2;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, s);
      ctx.moveTo(0, p);
      ctx.lineTo(s, p);
      ctx.stroke();
    }
    // rubber / oil stains
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * s;
      const y = Math.random() * s;
      const r = 10 + Math.random() * 40;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(60,58,55,0.18)');
      g.addColorStop(1, 'rgba(60,58,55,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  });
  const tarmacTex = canvasTexture(512, (ctx, s) => {
    speckle(ctx, s, '#4a4c50', 30, 16000, 1.3);
  });
  const mat = (tex: THREE.Texture, rough = 0.9) =>
    new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: rough, metalness: 0, depthWrite: false });

  const white = new THREE.Color('#ffffff');
  const inView = (p: Ring) => {
    for (let i = 0; i < p.length; i += 2) if (inBox(p[i], p[i + 1], view, 400)) return true;
    return false;
  };

  // concrete aprons
  const aprons = new Flat(15);
  for (const a of aero.aprons) if (inView(a.o)) aprons.poly(a.o, a.hs, white);
  group.add(aprons.mesh(mat(concreteTex, 0.92), 3, 0.004));

  // taxiways and runways (asphalt)
  const tarmac = new Flat(10);
  const taxiCol = new THREE.Color('#e9e9ea');
  for (const t of aero.taxiways) if (inView(t.p)) tarmac.ribbon(t.p, Math.min(t.w, 23), taxiCol);
  const rwyCol = new THREE.Color('#c9cacd');
  for (const r of aero.runways) if (inView(r.p)) tarmac.ribbon(r.p, r.w + 7, rwyCol, 0, false);
  for (const r of aero.runways) if (inView(r.p)) tarmac.ribbon(r.p, r.w, white, 0, false);
  group.add(tarmac.mesh(mat(tarmacTex, 0.78), 3, 0.005));

  // paint
  const paint = new Flat(1);
  const yellow = new THREE.Color('#ffc21a');
  const paintWhite = new THREE.Color('#f4f4f0');
  for (const t of aero.taxiways) if (inView(t.p)) paint.ribbon(t.p, 0.32, yellow, 0, false);
  for (const s of aero.stands) {
    if (!inView(s.p)) continue;
    paint.ribbon(s.p, 0.3, yellow, 0, false);
    // stop bar across the end of the lead-in line
    const n = s.p.length;
    const x = s.p[n - 2];
    const z = s.p[n - 1];
    const dx = x - s.p[n - 4];
    const dz = z - s.p[n - 3];
    const l = Math.hypot(dx, dz) || 1;
    const nx = -dz / l;
    const nz = dx / l;
    paint.ribbon([x - nx * 2.2, z - nz * 2.2, x + nx * 2.2, z + nz * 2.2], 0.4, yellow, 0, false);
  }

  for (const r of aero.runways) {
    if (!inView(r.p) || r.d) continue;
    const hw = r.w / 2;
    // edge lines
    paint.ribbon(r.p, 0.9, paintWhite, hw - 1.2, false);
    paint.ribbon(r.p, 0.9, paintWhite, -(hw - 1.2), false);
    const cum: number[] = [0];
    for (let i = 2; i < r.p.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(r.p[i] - r.p[i - 2], r.p[i + 1] - r.p[i - 1]));
    const L = cum[cum.length - 1];
    const at = (s: number) => {
      let k = 0;
      while (k < cum.length - 2 && cum[k + 1] < s) k++;
      const segL = cum[k + 1] - cum[k] || 1;
      const t = Math.max(0, Math.min(1, (s - cum[k]) / segL));
      const ax = r.p[k * 2];
      const az = r.p[k * 2 + 1];
      const bx = r.p[k * 2 + 2];
      const bz = r.p[k * 2 + 3];
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / segL, dz: (bz - az) / segL };
    };
    const bar = (s0: number, s1: number, lat: number, w: number) => {
      const a = at(s0);
      const b = at(s1);
      const nx = -a.dz;
      const nz = a.dx;
      paint.ribbon([a.x + nx * lat, a.z + nz * lat, b.x + nx * lat, b.z + nz * lat], w, paintWhite, 0, false);
    };
    // centre line: 30 m dashes, 20 m gaps
    for (let s = 120; s < L - 120; s += 50) bar(s, s + 30, 0, 0.9);
    for (const end of [0, 1]) {
      const sAt = (d: number) => (end ? L - d : d);
      const span = (d0: number, d1: number) => (end ? [sAt(d1), sAt(d0)] : [sAt(d0), sAt(d1)]) as [number, number];
      // threshold piano keys: 8 + 8 stripes
      for (let k = 0; k < 8; k++) {
        const lat = 3 + k * 2.4;
        for (const side of [-1, 1]) bar(...span(6, 36), side * lat, 1.6);
      }
      // aiming point: two broad bars 400 m in
      for (const side of [-1, 1]) bar(...span(400, 445), side * 7.5, 9);
      // touchdown zone bars
      for (const d of [150, 300, 600, 750]) for (const side of [-1, 1]) for (const k of [0, 1, 2]) bar(...span(d, d + 22), side * (5 + k * 3), 1.6);
    }
  }
  const paintMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.6,
    metalness: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  group.add(paint.mesh(paintMat, 7, 0.014));
  return group;
}
