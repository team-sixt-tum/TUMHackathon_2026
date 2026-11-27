import * as THREE from 'three';
import {
  HORIZONTAL_ROAD_ZS,
  INNER_BLOCK_SIDEWALKS,
  ROAD_HALF,
  ROAD_SEGMENTS,
  ROAD_WIDTH,
  SIDEWALK_HEIGHT,
  SIXT_LAYOUT,
  VERTICAL_ROAD_XS,
} from '../config/worldLayout';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { ProceduralTextures } from '../engine/ProceduralTextures';

export class RoadNetwork {
  public readonly group = new THREE.Group();

  constructor(physics: PhysicsWorld, textures: ProceduralTextures) {
    this.group.name = 'RoadNetwork';

    // 1. Solid continuous base ground collider covering the entire urban area (prevents any fall-through)
    // Top face sits at Y = 0.0
    physics.addStaticBox(-28, -0.5, 0, 88, 0.5, 118, 0.95, 0.02);

    // Base urban sub-ground mesh under everything so no cracks ever show
    const baseGroundMat = new THREE.MeshStandardMaterial({
      color: '#4e5548',
      roughness: 0.95,
      metalness: 0.0,
    });
    const baseGround = new THREE.Mesh(new THREE.PlaneGeometry(178, 240), baseGroundMat);
    baseGround.rotation.x = -Math.PI / 2;
    baseGround.position.set(-30, -0.02, 0);
    baseGround.receiveShadow = true;
    this.group.add(baseGround);

    // 2. Asphalt Roads
    const asphaltBaseTex = textures.getAsphaltTexture();
    const asphaltMatCache = new Map<string, THREE.MeshStandardMaterial>();
    const getAsphaltMat = (repeatX: number, repeatY: number) => {
      const key = `${repeatX.toFixed(1)}x${repeatY.toFixed(1)}`;
      let mat = asphaltMatCache.get(key);
      if (!mat) {
        const tex = asphaltBaseTex.clone();
        tex.needsUpdate = true;
        tex.repeat.set(repeatX, repeatY);
        mat = new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.84,
          metalness: 0.06,
        });
        asphaltMatCache.set(key, mat);
      }
      return mat;
    };

    for (const seg of ROAD_SEGMENTS) {
      const length = seg.max - seg.min;
      const mid = (seg.min + seg.max) * 0.5;
      if (seg.axis === 'z') {
        const mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(seg.width, length),
          getAsphaltMat(2, length / 10)
        );
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(seg.center, 0.01, mid);
        mesh.receiveShadow = true;
        this.group.add(mesh);
      } else {
        const mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(length, seg.width),
          getAsphaltMat(length / 10, 2)
        );
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(mid, 0.012, seg.center);
        mesh.receiveShadow = true;
        this.group.add(mesh);
      }
    }

    // Intersection asphalt pads (slightly above roads to eliminate Z-fighting at crossings)
    const interMat = getAsphaltMat(2, 2);
    for (const rx of VERTICAL_ROAD_XS) {
      for (const rz of HORIZONTAL_ROAD_ZS) {
        const pad = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_WIDTH + 0.4, ROAD_WIDTH + 0.4), interMat);
        pad.rotation.x = -Math.PI / 2;
        pad.position.set(rx, 0.016, rz);
        pad.receiveShadow = true;
        this.group.add(pad);
      }
    }

    // 3. Road Markings (Double yellow centerlines, white dashed lane dividers, edge lines, crosswalks)
    this.buildRoadMarkings();

    // 4. Raised Sidewalks & Curbs around city blocks and outer loop
    this.buildSidewalks(physics, textures);
  }

  private buildRoadMarkings(): void {
    const yellowMat = new THREE.MeshStandardMaterial({
      color: '#e5ad2e',
      roughness: 0.65,
      metalness: 0.0,
    });
    const whiteMat = new THREE.MeshStandardMaterial({
      color: '#ecebe6',
      roughness: 0.65,
      metalness: 0.0,
    });

    const addStrip = (
      x: number,
      z: number,
      w: number,
      d: number,
      mat: THREE.Material,
      y = 0.022
    ) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, y, z);
      m.receiveShadow = true;
      this.group.add(m);
    };

    // Vertical street segments between intersections: [-73..-7] and [7..73]
    const vSpans: Array<[number, number]> = [
      [-70, -10],
      [10, 70],
    ];
    for (const rx of VERTICAL_ROAD_XS) {
      for (const [zStart, zEnd] of vSpans) {
        const len = zEnd - zStart;
        const midZ = (zStart + zEnd) * 0.5;
        // Double yellow centerline
        addStrip(rx - 0.14, midZ, 0.12, len, yellowMat);
        addStrip(rx + 0.14, midZ, 0.12, len, yellowMat);
        // White road shoulder lines
        addStrip(rx - ROAD_HALF + 0.45, midZ, 0.14, len, whiteMat);
        addStrip(rx + ROAD_HALF - 0.45, midZ, 0.14, len, whiteMat);

        // Dashed lane markings in both directions
        for (let z = zStart + 2.5; z < zEnd - 2; z += 6) {
          addStrip(rx - 3.3, z, 0.12, 2.6, whiteMat);
          addStrip(rx + 3.3, z, 0.12, 2.6, whiteMat);
        }
      }
    }

    // Horizontal street segments between intersections: [-73..-27] and [-13..33]
    const hSpans: Array<[number, number]> = [
      [-70, -30],
      [-10, 30],
    ];
    for (const rz of HORIZONTAL_ROAD_ZS) {
      for (const [xStart, xEnd] of hSpans) {
        const len = xEnd - xStart;
        const midX = (xStart + xEnd) * 0.5;
        // Double yellow centerline
        addStrip(midX, rz - 0.14, len, 0.12, yellowMat);
        addStrip(midX, rz + 0.14, len, 0.12, yellowMat);
        // White road edge lines
        addStrip(midX, rz - ROAD_HALF + 0.45, len, 0.14, whiteMat);
        addStrip(midX, rz + ROAD_HALF - 0.45, len, 0.14, whiteMat);

        for (let x = xStart + 2.5; x < xEnd - 2; x += 6) {
          addStrip(x, rz - 3.3, 2.6, 0.12, whiteMat);
          addStrip(x, rz + 3.3, 2.6, 0.12, whiteMat);
        }
      }
    }

    // Zebra pedestrian crosswalks & stop bars at every intersection
    for (const rx of VERTICAL_ROAD_XS) {
      for (const rz of HORIZONTAL_ROAD_ZS) {
        // North and South crosswalks
        for (const dz of [-1, 1]) {
          const cz = rz + dz * (ROAD_HALF + 1.3);
          if (cz < -86 || cz > 86) continue;
          for (let sx = -5.4; sx <= 5.4; sx += 1.2) {
            addStrip(rx + sx, cz, 0.55, 2.3, whiteMat, 0.024);
          }
        }
        // West and East crosswalks
        for (const dx of [-1, 1]) {
          const cx = rx + dx * (ROAD_HALF + 1.3);
          if (cx < -86 || cx > 46) continue;
          for (let sz = -5.4; sz <= 5.4; sz += 1.2) {
            addStrip(cx, rz + sz, 2.3, 0.55, whiteMat, 0.024);
          }
        }
      }
    }
  }

  private buildSidewalks(physics: PhysicsWorld, textures: ProceduralTextures): void {
    const swTex = textures.getSidewalkTexture();
    const curbMat = new THREE.MeshStandardMaterial({
      color: '#c7b9a6',
      roughness: 0.85,
      metalness: 0.02,
    });

    const addRaisedSlab = (
      minX: number,
      maxX: number,
      minZ: number,
      maxZ: number,
      height = SIDEWALK_HEIGHT,
      addCollider = true
    ) => {
      const w = maxX - minX;
      const d = maxZ - minZ;
      if (w <= 0.1 || d <= 0.1) return;
      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;

      const tex = swTex.clone();
      tex.needsUpdate = true;
      tex.repeat.set(Math.max(1, w / 4), Math.max(1, d / 4));
      const topMat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.86,
        metalness: 0.02,
      });

      const slab = new THREE.Mesh(new THREE.BoxGeometry(w, height, d), [
        curbMat,
        curbMat,
        topMat,
        curbMat,
        curbMat,
        curbMat,
      ]);
      slab.position.set(cx, height * 0.5, cz);
      slab.receiveShadow = true;
      slab.castShadow = false;
      this.group.add(slab);

      if (addCollider) {
        // Slightly lower physics step so vehicles ride smoothly onto sidewalks if needed
        physics.addStaticBox(cx, height * 0.42, cz, w * 0.5, height * 0.42, d * 0.5, 0.9, 0.02);
      }
    };

    // Standard full sidewalk slabs for NW, SW, SE inner blocks
    for (const key of ['northWest', 'southWest', 'southEast'] as const) {
      const b = INNER_BLOCK_SIDEWALKS[key];
      addRaisedSlab(b.minX, b.maxX, b.minZ, b.maxZ);
    }

    // SIXT Station block (NE): raised sidewalk perimeter WITH flush wide driveways into the parking lot!
    // Block sidewalk outer bounds: X: -13..33, Z: -73..-7
    // Lot bounds: X: -10..30, Z: -44..-10 (stays flush at Y=0.02 for smooth car entry/exit!)
    // North sidewalk & building pad (-13..33, -73..-44)
    addRaisedSlab(-13, 33, -73, -44);
    // West sidewalk strip along Collins Ave (-13..-10, -44..-7)
    addRaisedSlab(-13, -10, -44, -7);
    // East sidewalk along Ocean Drive, split around eastDrivewayZ (-28..-16)
    addRaisedSlab(30, 33, -44, SIXT_LAYOUT.eastDrivewayZ.min);
    addRaisedSlab(30, 33, SIXT_LAYOUT.eastDrivewayZ.max, -7);
    // South sidewalk along SIXT Plaza Way, split around southDrivewayX (4..18)
    addRaisedSlab(-10, SIXT_LAYOUT.southDrivewayX.min, -10, -7);
    addRaisedSlab(SIXT_LAYOUT.southDrivewayX.max, 30, -10, -7);

    // Outer perimeter sidewalks framing the continuous driving loop:
    // West of Biscayne Way (X = -114..-87, Z = -108..108)
    addRaisedSlab(-114, -87, -108, 108);
    // North of Flamingo Blvd (X = -87..47, Z = -108..-87)
    addRaisedSlab(-87, 47, -108, -87);
    // South of Palm Harbor Blvd (X = -87..47, Z = 87..108)
    addRaisedSlab(-87, 47, 87, 108);
  }
}
