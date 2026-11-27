import * as THREE from 'three';
import { COASTAL_ZONES, createSeededRandom, SIDEWALK_HEIGHT } from '../config/worldLayout';
import { PhysicsWorld } from '../engine/PhysicsWorld';

/**
 * Instanced wind-animated tropical palm trees, golden-hour streetlights,
 * boardwalk benches, tropical planters, traffic signs, and perimeter hedges.
 */
export class VegetationAndProps {
  public readonly group = new THREE.Group();
  private readonly windUniform = { value: 0 };

  constructor(physics: PhysicsWorld) {
    this.group.name = 'VegetationAndProps';

    this.buildInstancedPalmTrees(physics);
    this.buildStreetLights(physics);
    this.buildBenchesAndPlanters(physics);
    this.buildTrafficSigns(physics);
    this.buildPerimeterHedges();
  }

  private buildInstancedPalmTrees(physics: PhysicsWorld): void {
    const rand = createSeededRandom(777);

    // Carefully curated palm tree placements along Ocean Drive, Boardwalk, Avenues, SIXT Plaza, and Beach
    const placements: Array<{ x: number; z: number; scale: number; yaw: number; collider: boolean }> = [];

    const addPalm = (x: number, z: number, minScale = 0.85, maxScale = 1.25, collider = true) => {
      placements.push({
        x,
        z,
        scale: minScale + rand() * (maxScale - minScale),
        yaw: rand() * Math.PI * 2,
        collider,
      });
    };

    // 1. Iconic Ocean Drive & Beachfront Boardwalk palm colonnade!
    for (let z = -96; z <= 96; z += 14) {
      addPalm(49.2, z, 0.95, 1.32, true);
      if (Math.abs(z) > 10 && Math.abs(z - 80) > 10 && Math.abs(z + 80) > 10) {
        // West sidewalk of Ocean Drive (skip SIXT east driveway -28..-16)
        if (z < -30 || z > -14) {
          addPalm(31.2, z + 4, 0.9, 1.18, true);
        }
      }
    }

    // 2. Sandy beach tropical palm groves
    const beachPalms: Array<[number, number]> = [
      [60, -88], [62, -74], [59, -56], [61, -38], [60, -18],
      [61, 14], [59, 34], [62, 54], [60, 74], [61, 92],
      [66, -80], [67, 78], [65, -24], [66, 40],
    ];
    for (const [bx, bz] of beachPalms) {
      addPalm(bx + (rand() - 0.5) * 2, bz + (rand() - 0.5) * 2, 0.92, 1.3, true);
    }

    // 3. Collins Avenue & Biscayne Way sidewalks
    for (const z of [-64, -46, -28, 22, 42, 60]) {
      addPalm(-29.2, z, 0.88, 1.15, true);
      addPalm(-11.2, z, 0.88, 1.15, true);
      addPalm(-71.2, z, 0.88, 1.15, true);
      addPalm(-89.2, z, 0.92, 1.22, true);
    }

    // 4. Flamingo Blvd & Palm Harbor Blvd palms
    for (const x of [-64, -46, -2, 18]) {
      addPalm(x, -89.2, 0.9, 1.2, true);
      addPalm(x, 89.2, 0.9, 1.2, true);
    }

    // 5. SIXT Station entrance accent palms
    addPalm(-7.8, -45.5, 0.95, 1.05, true);
    addPalm(27.8, -45.5, 0.95, 1.05, true);

    // Build curved palm trunk geometry (merged segmented rings with gentle tropical lean)
    const trunkGeo = this.createPalmTrunkGeometry();
    const frondCrownGeo = this.createPalmCrownGeometry();

    const trunkMat = new THREE.MeshStandardMaterial({
      color: '#7c624c',
      roughness: 0.92,
      metalness: 0.0,
    });

    const frondMat = new THREE.MeshStandardMaterial({
      color: '#3c8044',
      roughness: 0.68,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });

    // Inject gentle coastal tropical breeze sway into palm fronds via vertex shader hook!
    const windUniform = this.windUniform;
    frondMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = windUniform;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
         uniform float uWindTime;`
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float tipDist = length(position.xz);
         float phase = uWindTime * 1.65 + instanceMatrix[3].x * 0.17 + instanceMatrix[3].z * 0.13;
         float sway = sin(phase) * 0.12 * tipDist + cos(phase * 1.7 + position.x) * 0.05 * tipDist;
         transformed.y += sway * 0.45;
         transformed.x += sway * 0.65;
         transformed.z += sway * 0.35;`
      );
    };

    const count = placements.length;
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    trunkInst.castShadow = true;
    trunkInst.receiveShadow = true;

    const crownInst = new THREE.InstancedMesh(frondCrownGeo, frondMat, count);
    crownInst.castShadow = true;
    crownInst.receiveShadow = false;

    const dummy = new THREE.Object3D();
    const crownDummy = new THREE.Object3D();

    for (let i = 0; i < count; i++) {
      const p = placements[i];
      const groundY =
        p.x >= COASTAL_ZONES.beachMinX
          ? 0.14 - ((p.x - 55.5) / 48) * 0.76
          : SIDEWALK_HEIGHT;

      dummy.position.set(p.x, groundY - 0.05, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      // Crown sits neatly at the curved tip of the trunk (local offset [0.85, 8.2, 0])
      const tipLocal = new THREE.Vector3(0.85 * p.scale, 8.15 * p.scale, 0);
      tipLocal.applyAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw);
      crownDummy.position.set(p.x + tipLocal.x, groundY + tipLocal.y - 0.05, p.z + tipLocal.z);
      crownDummy.rotation.set(0, p.yaw, 0);
      crownDummy.scale.setScalar(p.scale);
      crownDummy.updateMatrix();
      crownInst.setMatrixAt(i, crownDummy.matrix);

      if (p.collider) {
        physics.addStaticCylinder(p.x, groundY + 2.2, p.z, 2.2, 0.28 * p.scale);
      }
    }

    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    this.group.add(trunkInst, crownInst);
  }

  private createPalmTrunkGeometry(): THREE.BufferGeometry {
    const height = 8.2;
    const radialSegs = 7;
    const heightSegs = 10;
    const geo = new THREE.CylinderGeometry(0.16, 0.34, height, radialSegs, heightSegs, false);
    geo.translate(0, height * 0.5, 0);

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = y / height;
      // Graceful tropical curve + subtle coconut-palm bark ring taper
      const curveX = Math.pow(t, 1.85) * 0.85;
      const ring = 1.0 + Math.sin(t * Math.PI * 16) * 0.06;
      pos.setX(i, pos.getX(i) * ring + curveX);
      pos.setZ(i, pos.getZ(i) * ring);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private createPalmCrownGeometry(): THREE.BufferGeometry {
    // Build 11 arched palm fronds merged into one efficient BufferGeometry
    const frondCount = 11;
    const segs = 6;
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];

    let vertexOffset = 0;

    for (let f = 0; f < frondCount; f++) {
      const angle = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.16;
      const tierLift = f % 2 === 0 ? 0.55 : 1.05;
      const frondLen = f % 2 === 0 ? 3.5 : 2.9;

      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const perpX = -sinA;
      const perpZ = cosA;

      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const r = t * frondLen;
        // Arched graceful droop
        const y = Math.sin(t * Math.PI * 0.78) * tierLift - Math.pow(t, 2.2) * 1.45;
        const halfWidth = Math.sin(t * Math.PI) * 0.56 + 0.04;
        const vFold = -halfWidth * 0.25; // Natural V-shaped frond crease

        // Left, center spine, right
        const cx = cosA * r;
        const cz = sinA * r;

        positions.push(cx - perpX * halfWidth, y + vFold, cz - perpZ * halfWidth);
        positions.push(cx, y + 0.08, cz);
        positions.push(cx + perpX * halfWidth, y + vFold, cz + perpZ * halfWidth);

        normals.push(-perpX * 0.3, 0.95, -perpZ * 0.3);
        normals.push(0, 1, 0);
        normals.push(perpX * 0.3, 0.95, perpZ * 0.3);

        if (s < segs) {
          const row = vertexOffset + s * 3;
          const next = row + 3;
          // Left blade quad
          indices.push(row, next, row + 1);
          indices.push(row + 1, next, next + 1);
          // Right blade quad
          indices.push(row + 1, next + 1, row + 2);
          indices.push(row + 2, next + 1, next + 2);
        }
      }
      vertexOffset += (segs + 1) * 3;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildStreetLights(physics: PhysicsWorld): void {
    const poleMat = new THREE.MeshStandardMaterial({
      color: '#20262f',
      roughness: 0.45,
      metalness: 0.7,
    });
    const lanternMat = new THREE.MeshStandardMaterial({
      color: '#ffe6bc',
      emissive: '#ffba6b',
      emissiveIntensity: 1.7,
      roughness: 0.2,
    });

    const coords: Array<{ x: number; z: number; rotY: number }> = [];

    // Along Ocean Drive, Collins Ave, Biscayne Way
    for (const z of [-62, -26, 22, 58]) {
      coords.push({ x: 48.0, z, rotY: Math.PI });
      coords.push({ x: -12.2, z, rotY: Math.PI });
      coords.push({ x: -72.2, z, rotY: Math.PI });
    }
    // Along Flamingo Blvd & Palm Harbor Blvd
    for (const x of [-56, -4, 24]) {
      coords.push({ x, z: -88.2, rotY: Math.PI * 0.5 });
      coords.push({ x, z: 88.2, rotY: -Math.PI * 0.5 });
    }

    const poleGeo = new THREE.CylinderGeometry(0.09, 0.14, 6.4, 8);
    const armGeo = new THREE.BoxGeometry(1.5, 0.12, 0.12);
    const lampGeo = new THREE.SphereGeometry(0.24, 10, 8);

    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, coords.length);
    const armInst = new THREE.InstancedMesh(armGeo, poleMat, coords.length);
    const lampInst = new THREE.InstancedMesh(lampGeo, lanternMat, coords.length);
    poleInst.castShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < coords.length; i++) {
      const c = coords[i];
      dummy.position.set(c.x, SIDEWALK_HEIGHT + 3.2, c.z);
      dummy.rotation.set(0, c.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);

      const armOffset = new THREE.Vector3(0.65, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), c.rotY);
      dummy.position.set(c.x + armOffset.x, SIDEWALK_HEIGHT + 6.3, c.z + armOffset.z);
      dummy.updateMatrix();
      armInst.setMatrixAt(i, dummy.matrix);

      const lampOffset = new THREE.Vector3(1.25, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), c.rotY);
      dummy.position.set(c.x + lampOffset.x, SIDEWALK_HEIGHT + 6.12, c.z + lampOffset.z);
      dummy.updateMatrix();
      lampInst.setMatrixAt(i, dummy.matrix);

      physics.addStaticCylinder(c.x, SIDEWALK_HEIGHT + 3.0, c.z, 3.0, 0.16);
    }

    poleInst.instanceMatrix.needsUpdate = true;
    armInst.instanceMatrix.needsUpdate = true;
    lampInst.instanceMatrix.needsUpdate = true;
    this.group.add(poleInst, armInst, lampInst);
  }

  private buildBenchesAndPlanters(physics: PhysicsWorld): void {
    const woodMat = new THREE.MeshStandardMaterial({ color: '#9c6842', roughness: 0.8 });
    const metalMat = new THREE.MeshStandardMaterial({ color: '#24272f', roughness: 0.45, metalness: 0.7 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#e3d5c3', roughness: 0.85 });
    const bushMat = new THREE.MeshStandardMaterial({ color: '#2d7a43', roughness: 0.82 });
    const flowerMat = new THREE.MeshStandardMaterial({ color: '#e8437f', roughness: 0.7 });

    // Coastal boardwalk benches facing the ocean
    const benchZs = [-76, -42, -16, 16, 46, 74];
    for (const bz of benchZs) {
      const bench = new THREE.Group();
      bench.position.set(53.4, SIDEWALK_HEIGHT, bz);

      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.1, 2.2), woodMat);
      seat.position.y = 0.48;
      seat.castShadow = true;
      bench.add(seat);

      const back = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.52, 2.2), woodMat);
      back.position.set(-0.28, 0.78, 0);
      back.rotation.z = 0.15;
      back.castShadow = true;
      bench.add(back);

      for (const lz of [-0.85, 0.85]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.46, 0.1), metalMat);
        leg.position.set(0, 0.23, lz);
        bench.add(leg);
      }

      this.group.add(bench);
      physics.addStaticBox(53.4, SIDEWALK_HEIGHT + 0.42, bz, 0.4, 0.42, 1.15);
    }

    // Tropical stone planters with bougainvillea accents
    const planterCoords: Array<[number, number]> = [
      [30.5, 16], [30.5, 38], [30.5, 62],
      [-11.5, -52], [29.0, -52],
      [-29.5, -16], [-29.5, 16],
    ];
    for (const [px, pz] of planterCoords) {
      const planter = new THREE.Group();
      planter.position.set(px, SIDEWALK_HEIGHT, pz);

      const box = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.65, 1.4), stoneMat);
      box.position.y = 0.325;
      box.castShadow = true;
      box.receiveShadow = true;
      planter.add(box);

      const shrub = new THREE.Mesh(new THREE.DodecahedronGeometry(0.68, 1), bushMat);
      shrub.position.y = 0.92;
      shrub.scale.set(1.1, 0.85, 1.1);
      shrub.castShadow = true;
      planter.add(shrub);

      const bloom = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), flowerMat);
      bloom.position.set(0.22, 1.28, 0.12);
      planter.add(bloom);

      this.group.add(planter);
      physics.addStaticBox(px, SIDEWALK_HEIGHT + 0.45, pz, 0.72, 0.45, 0.72);
    }
  }

  private buildTrafficSigns(physics: PhysicsWorld): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: '#b4bcc8', roughness: 0.4, metalness: 0.75 });
    const stopMat = new THREE.MeshStandardMaterial({ color: '#d62828', roughness: 0.45 });
    const speedMat = new THREE.MeshStandardMaterial({ color: '#f4f4f0', roughness: 0.55 });

    const signLocations: Array<{ x: number; z: number; rotY: number; type: 'stop' | 'speed' }> = [
      { x: 31.8, z: -8.2, rotY: 0, type: 'stop' },
      { x: 31.8, z: 8.2, rotY: Math.PI, type: 'stop' },
      { x: -11.8, z: -8.2, rotY: 0, type: 'stop' },
      { x: -28.2, z: 8.2, rotY: Math.PI, type: 'stop' },
      { x: 48.2, z: -48, rotY: -Math.PI * 0.5, type: 'speed' },
      { x: 48.2, z: 48, rotY: -Math.PI * 0.5, type: 'speed' },
    ];

    for (const s of signLocations) {
      const g = new THREE.Group();
      g.position.set(s.x, SIDEWALK_HEIGHT, s.z);
      g.rotation.y = s.rotY;

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.7, 6), poleMat);
      pole.position.y = 1.35;
      pole.castShadow = true;
      g.add(pole);

      if (s.type === 'stop') {
        const oct = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.05, 8), stopMat);
        oct.rotation.x = Math.PI * 0.5;
        oct.rotation.z = Math.PI / 8;
        oct.position.y = 2.55;
        g.add(oct);
      } else {
        const rect = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.72, 0.05), speedMat);
        rect.position.y = 2.55;
        g.add(rect);
      }

      this.group.add(g);
      physics.addStaticCylinder(s.x, SIDEWALK_HEIGHT + 1.3, s.z, 1.3, 0.12);
    }
  }

  private buildPerimeterHedges(): void {
    // Lush tropical hedges & low coastal boundary walls framing North, South, and West edges
    const hedgeMat = new THREE.MeshStandardMaterial({ color: '#27663a', roughness: 0.9 });
    const wallMat = new THREE.MeshStandardMaterial({ color: '#e1d3c1', roughness: 0.85 });

    // North bayfront hedge & stone wall
    const northWall = new THREE.Mesh(new THREE.BoxGeometry(208, 1.6, 1.2), wallMat);
    northWall.position.set(-10, 0.8, -107.2);
    this.group.add(northWall);

    const northHedge = new THREE.Mesh(new THREE.BoxGeometry(206, 2.1, 2.0), hedgeMat);
    northHedge.position.set(-10, 1.05, -105.6);
    this.group.add(northHedge);

    // South pointe park hedge & stone wall
    const southWall = new THREE.Mesh(new THREE.BoxGeometry(208, 1.6, 1.2), wallMat);
    southWall.position.set(-10, 0.8, 107.2);
    this.group.add(southWall);

    const southHedge = new THREE.Mesh(new THREE.BoxGeometry(206, 2.1, 2.0), hedgeMat);
    southHedge.position.set(-10, 1.05, 105.6);
    this.group.add(southHedge);

    // West resort boundary hedge
    const westHedge = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.4, 214), hedgeMat);
    westHedge.position.set(-111.2, 1.2, 0);
    this.group.add(westHedge);
  }

  public update(elapsedTime: number): void {
    this.windUniform.value = elapsedTime;
  }
}
