import * as THREE from 'three';
import { SIDEWALK_HEIGHT, SIXT_LAYOUT, SIXT_PARKING_BAYS } from '../config/worldLayout';
import {
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_PROP,
  COLLISION_GROUP_VEHICLE,
  COLLISION_GROUP_WORLD,
  makeCollisionGroups,
  PhysicsWorld,
} from '../engine/PhysicsWorld';
import { ProceduralTextures } from '../engine/ProceduralTextures';

/**
 * Builds the iconic orange-and-black SIXT Flagship Rental Station,
 * accessible rental parking lot, painted bays, roadside pylon, and
 * knockable dynamic physics traffic cones.
 */
export class SixtStation {
  public readonly group = new THREE.Group();
  private readonly glowMaterials: THREE.MeshStandardMaterial[] = [];

  constructor(physics: PhysicsWorld, textures: ProceduralTextures) {
    this.group.name = 'SixtFlagshipStation';

    this.buildShowroomBuilding(physics, textures);
    this.buildParkingLot(physics, textures);
    this.buildCornerPylon(physics, textures);
    this.buildDynamicCones(physics);
  }

  private buildShowroomBuilding(physics: PhysicsWorld, textures: ProceduralTextures): void {
    const b = SIXT_LAYOUT.building;
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const cx = (b.minX + b.maxX) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;
    const baseY = SIDEWALK_HEIGHT;
    const buildingH = 7.4;

    const obsidianMat = new THREE.MeshStandardMaterial({
      color: '#14161b',
      roughness: 0.42,
      metalness: 0.45,
    });
    const brushedMetalMat = new THREE.MeshStandardMaterial({
      color: '#2c303a',
      roughness: 0.35,
      metalness: 0.72,
    });
    const sixtOrangeMat = new THREE.MeshStandardMaterial({
      color: '#ff5f00',
      roughness: 0.32,
      metalness: 0.12,
    });
    const sixtOrangeGlow = new THREE.MeshStandardMaterial({
      color: '#ff6a00',
      emissive: '#ff5500',
      emissiveIntensity: 1.15,
      roughness: 0.25,
    });
    this.glowMaterials.push(sixtOrangeGlow);

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#1b2735',
      roughness: 0.08,
      metalness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      transparent: true,
      opacity: 0.72,
    });
    const warmInteriorMat = new THREE.MeshStandardMaterial({
      color: '#ffe2c2',
      emissive: '#ffad66',
      emissiveIntensity: 0.55,
      roughness: 0.8,
    });

    // Main dark architectural shell (back wall, roof slab, side piers)
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(w, buildingH, d * 0.42), obsidianMat);
    backWall.position.set(cx, baseY + buildingH * 0.5, b.minZ + d * 0.21);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    this.group.add(backWall);

    // Interior warm illuminated showroom backdrop & SIXT orange reception counter
    const interiorBack = new THREE.Mesh(new THREE.BoxGeometry(w - 2.4, buildingH - 1.4, 0.3), warmInteriorMat);
    interiorBack.position.set(cx, baseY + buildingH * 0.48, cz - 1.2);
    this.group.add(interiorBack);

    const desk = new THREE.Mesh(new THREE.BoxGeometry(8.5, 1.15, 1.4), sixtOrangeMat);
    desk.position.set(cx, baseY + 0.58, cz + 1.8);
    this.group.add(desk);

    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.12, 1.65), obsidianMat);
    deskTop.position.set(cx, baseY + 1.2, cz + 1.8);
    this.group.add(deskTop);

    // Lounge sofas visible inside the glass showroom
    for (const sx of [cx - 9.5, cx + 9.5]) {
      const sofa = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.85, 1.4), brushedMetalMat);
      sofa.position.set(sx, baseY + 0.45, cz + 1.6);
      this.group.add(sofa);
    }

    // Floor-to-ceiling tinted glass showroom enclosure
    const glassFront = new THREE.Mesh(new THREE.BoxGeometry(w - 0.8, buildingH - 0.8, d * 0.58), glassMat);
    glassFront.position.set(cx, baseY + (buildingH - 0.8) * 0.5, cz + d * 0.2);
    this.group.add(glassFront);

    // Steel structural mullions along front facade
    for (let x = b.minX + 0.3; x <= b.maxX - 0.2; x += 4.5) {
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.28, buildingH, 0.35), brushedMetalMat);
      mullion.position.set(x, baseY + buildingH * 0.5, b.maxZ);
      mullion.castShadow = true;
      this.group.add(mullion);
    }

    // Roof slab + dramatic cantilevered SIXT orange canopy over the front plaza!
    const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(w + 1.6, 0.85, d + 1.4), obsidianMat);
    roofSlab.position.set(cx, baseY + buildingH + 0.35, cz);
    roofSlab.castShadow = true;
    roofSlab.receiveShadow = true;
    this.group.add(roofSlab);

    const canopy = SIXT_LAYOUT.canopy;
    const canopyW = canopy.maxX - canopy.minX;
    const canopyD = canopy.maxZ - canopy.minZ;
    const canopyCx = (canopy.minX + canopy.maxX) * 0.5;
    const canopyCz = (canopy.minZ + canopy.maxZ) * 0.5;
    const canopyY = baseY + 4.95;

    const canopyTop = new THREE.Mesh(new THREE.BoxGeometry(canopyW, 0.48, canopyD), obsidianMat);
    canopyTop.position.set(canopyCx, canopyY + 0.16, canopyCz);
    canopyTop.castShadow = true;
    this.group.add(canopyTop);

    // Vibrant glowing SIXT orange canopy fascia trim
    const canopyFascia = new THREE.Mesh(new THREE.BoxGeometry(canopyW + 0.16, 0.26, canopyD + 0.16), sixtOrangeGlow);
    canopyFascia.position.set(canopyCx, canopyY - 0.08, canopyCz);
    this.group.add(canopyFascia);

    // Sleek angled support columns at the outer corners of the canopy (wide clearance so player walks freely)
    for (const px of [canopy.minX + 1.2, canopy.maxX - 1.2]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.52, canopyY - baseY, 0.52), obsidianMat);
      pillar.position.set(px, baseY + (canopyY - baseY) * 0.5, canopy.maxZ - 0.8);
      pillar.castShadow = true;
      this.group.add(pillar);
      physics.addStaticBox(px, baseY + (canopyY - baseY) * 0.5, canopy.maxZ - 0.8, 0.32, (canopyY - baseY) * 0.5, 0.32);
    }

    // Illuminated Rooftop SIXT Monolith Signs (facing South toward lot & East toward Ocean Drive)
    const signMainTex = textures.getSixtSignTexture('SIXT', 'MIAMI BEACH  •  PREMIUM FLEET', false);
    const signMainMat = new THREE.MeshStandardMaterial({
      map: signMainTex,
      emissiveMap: signMainTex,
      emissive: new THREE.Color('#ff8c42'),
      emissiveIntensity: 0.72,
      roughness: 0.3,
    });
    const signSouth = new THREE.Mesh(new THREE.BoxGeometry(14.5, 3.2, 0.55), [
      obsidianMat,
      obsidianMat,
      obsidianMat,
      obsidianMat,
      signMainMat,
      signMainMat,
    ]);
    signSouth.position.set(cx, baseY + buildingH + 2.35, b.maxZ - 0.4);
    signSouth.castShadow = true;
    this.group.add(signSouth);

    const signEastTex = textures.getSixtSignTexture('SIXT', 'RENT A CAR', true);
    const signEastMat = new THREE.MeshStandardMaterial({
      map: signEastTex,
      emissiveMap: signEastTex,
      emissive: new THREE.Color('#ff7020'),
      emissiveIntensity: 0.8,
      roughness: 0.3,
    });
    const signEast = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.8, 11.0), [
      signEastMat,
      signEastMat,
      obsidianMat,
      obsidianMat,
      obsidianMat,
      obsidianMat,
    ]);
    signEast.position.set(b.maxX + 0.1, baseY + buildingH + 2.15, cz);
    signEast.castShadow = true;
    this.group.add(signEast);

    // Rooftop architectural louver screen
    const louver = new THREE.Mesh(new THREE.BoxGeometry(w * 0.7, 1.3, 4.5), brushedMetalMat);
    louver.position.set(cx, baseY + buildingH + 1.35, b.minZ + 4.0);
    this.group.add(louver);

    // Solid building physics collider
    physics.addStaticBox(cx, baseY + buildingH * 0.5, cz, w * 0.5 + 0.1, buildingH * 0.5, d * 0.5 + 0.1);
  }

  private buildParkingLot(physics: PhysicsWorld, textures: ProceduralTextures): void {
    const lot = SIXT_LAYOUT.lot;
    const w = lot.maxX - lot.minX;
    const d = lot.maxZ - lot.minZ;
    const cx = (lot.minX + lot.maxX) * 0.5;
    const cz = (lot.minZ + lot.maxZ) * 0.5;

    // Crisp dark architectural lot asphalt flush with the street aprons
    const lotTex = textures.getAsphaltTexture().clone();
    lotTex.needsUpdate = true;
    lotTex.repeat.set(5, 5);
    const lotMat = new THREE.MeshStandardMaterial({
      map: lotTex,
      color: '#252830',
      roughness: 0.78,
      metalness: 0.08,
    });
    const lotMesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lotMat);
    lotMesh.rotation.x = -Math.PI / 2;
    lotMesh.position.set(cx, 0.018, cz);
    lotMesh.receiveShadow = true;
    this.group.add(lotMesh);

    // Flush asphalt driveway aprons bridging lot to Ocean Drive and SIXT Plaza Way
    const eastApron = new THREE.Mesh(
      new THREE.PlaneGeometry(4.2, SIXT_LAYOUT.eastDrivewayZ.max - SIXT_LAYOUT.eastDrivewayZ.min),
      lotMat
    );
    eastApron.rotation.x = -Math.PI / 2;
    eastApron.position.set(
      31.5,
      0.017,
      (SIXT_LAYOUT.eastDrivewayZ.min + SIXT_LAYOUT.eastDrivewayZ.max) * 0.5
    );
    eastApron.receiveShadow = true;
    this.group.add(eastApron);

    const southApron = new THREE.Mesh(
      new THREE.PlaneGeometry(SIXT_LAYOUT.southDrivewayX.max - SIXT_LAYOUT.southDrivewayX.min, 4.2),
      lotMat
    );
    southApron.rotation.x = -Math.PI / 2;
    southApron.position.set(
      (SIXT_LAYOUT.southDrivewayX.min + SIXT_LAYOUT.southDrivewayX.max) * 0.5,
      0.017,
      -8.5
    );
    southApron.receiveShadow = true;
    this.group.add(southApron);

    // Painted SIXT orange parking bay lines, bay numbers, and low wheel stops
    const orangePaintMat = new THREE.MeshStandardMaterial({
      color: '#ff5f00',
      roughness: 0.55,
    });
    const whitePaintMat = new THREE.MeshStandardMaterial({
      color: '#f0eee9',
      roughness: 0.6,
    });
    const wheelStopMat = new THREE.MeshStandardMaterial({
      color: '#1b1d24',
      roughness: 0.65,
    });

    for (const bay of SIXT_PARKING_BAYS) {
      // Side bay stripes
      for (const sx of [-2.45, 2.45]) {
        const line = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 6.2), orangePaintMat);
        line.rotation.x = -Math.PI / 2;
        line.position.set(bay.x + sx, 0.024, bay.z);
        this.group.add(line);
      }

      // Front bay header bar
      const frontBar = new THREE.Mesh(new THREE.PlaneGeometry(4.9, 0.2), whitePaintMat);
      frontBar.rotation.x = -Math.PI / 2;
      frontBar.position.set(bay.x, 0.024, bay.z - 3.1);
      this.group.add(frontBar);

      // Painted bay number decal right in front of each car
      const numTex = textures.getBayNumberTexture(bay.label);
      const numMat = new THREE.MeshStandardMaterial({
        map: numTex,
        transparent: true,
        roughness: 0.7,
      });
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), numMat);
      decal.rotation.x = -Math.PI / 2;
      decal.position.set(bay.x, 0.025, bay.z + 4.3);
      this.group.add(decal);

      // Low visual rubber wheel stop behind bay
      const stop = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.11, 0.22), wheelStopMat);
      stop.position.set(bay.x, 0.06, bay.z - 2.65);
      stop.castShadow = true;
      this.group.add(stop);
    }

    // Modern dark lot light poles with glowing warm LED heads at lot corners
    const poleMat = new THREE.MeshStandardMaterial({ color: '#181a20', roughness: 0.4, metalness: 0.7 });
    const ledMat = new THREE.MeshStandardMaterial({
      color: '#fff0d6',
      emissive: '#ffd194',
      emissiveIntensity: 1.6,
    });
    const poleCoords: Array<[number, number]> = [
      [-8.8, -12.5],
      [28.5, -12.5],
      [-8.8, -41.5],
      [28.5, -41.5],
    ];
    for (const [px, pz] of poleCoords) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 6.2, 10), poleMat);
      pole.position.set(px, 3.1, pz);
      pole.castShadow = true;
      this.group.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 0.35), poleMat);
      arm.position.set(px + (px < 10 ? 0.55 : -0.55), 6.15, pz);
      this.group.add(arm);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.1, 0.32), ledMat);
      head.position.set(px + (px < 10 ? 0.85 : -0.85), 6.08, pz);
      this.group.add(head);

      physics.addStaticCylinder(px, 3.1, pz, 3.1, 0.22);
    }
  }

  private buildCornerPylon(physics: PhysicsWorld, textures: ProceduralTextures): void {
    // Iconic tall SIXT totem pylon at the prime Ocean Drive & SIXT Plaza Way corner (X=30.8, Z=-9.2)
    const px = 31.0;
    const pz = -9.2;
    const baseY = SIDEWALK_HEIGHT;

    const blackMat = new THREE.MeshStandardMaterial({
      color: '#121318',
      roughness: 0.35,
      metalness: 0.5,
    });
    const orangeGlow = new THREE.MeshStandardMaterial({
      color: '#ff5f00',
      emissive: '#ff5500',
      emissiveIntensity: 1.25,
      roughness: 0.25,
    });
    this.glowMaterials.push(orangeGlow);

    const totem = new THREE.Mesh(new THREE.BoxGeometry(1.9, 8.6, 0.85), blackMat);
    totem.position.set(px, baseY + 4.3, pz);
    totem.rotation.y = -Math.PI * 0.25;
    totem.castShadow = true;
    this.group.add(totem);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.02, 1.8, 0.9), orangeGlow);
    stripe.position.set(px, baseY + 6.9, pz);
    stripe.rotation.y = -Math.PI * 0.25;
    this.group.add(stripe);

    const tex = textures.getSixtSignTexture('SIXT', 'DRIVE NOW', false);
    const faceMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color('#ff8030'),
      emissiveIntensity: 0.75,
    });
    const signPanel = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.5), faceMat);
    signPanel.position.set(px + 0.36, baseY + 6.9, pz + 0.36);
    signPanel.rotation.y = Math.PI * 0.25;
    this.group.add(signPanel);

    physics.addStaticBox(px, baseY + 4.3, pz, 0.85, 4.3, 0.85, 0.6, 0.05, -Math.PI * 0.25);
  }

  private buildDynamicCones(physics: PhysicsWorld): void {
    // Interactive knockable Rapier physics traffic cones!
    const orangeMat = new THREE.MeshStandardMaterial({
      color: '#ff5f00',
      roughness: 0.45,
      metalness: 0.05,
    });
    const whiteMat = new THREE.MeshStandardMaterial({
      color: '#f4f4f4',
      emissive: '#ffffff',
      emissiveIntensity: 0.18,
      roughness: 0.4,
    });
    const baseMat = new THREE.MeshStandardMaterial({
      color: '#1b1d22',
      roughness: 0.85,
    });

    const baseGeo = new THREE.BoxGeometry(0.46, 0.07, 0.46);
    const coneGeo = new THREE.ConeGeometry(0.18, 0.68, 12);
    const bandGeo = new THREE.CylinderGeometry(0.088, 0.125, 0.16, 12);

    const conePositions: Array<[number, number]> = [
      // Flanking the SIXT lot entrance & service lane
      [27.2, -14.0],
      [27.2, -30.0],
      [2.5, -11.5],
      [19.5, -11.5],
      [-7.2, -24.0],
      [-7.2, -28.0],
      // Coastal chicane cones along Ocean Drive edge for fun physics testing
      [46.0, -34.0],
      [46.0, -28.0],
      [46.0, 22.0],
      [46.0, 28.0],
    ];

    for (const [cx, cz] of conePositions) {
      const coneGroup = new THREE.Group();
      const base = new THREE.Mesh(baseGeo, baseMat);
      base.position.y = -0.31;
      base.castShadow = true;
      coneGroup.add(base);

      const body = new THREE.Mesh(coneGeo, orangeMat);
      body.position.y = 0.03;
      body.castShadow = true;
      coneGroup.add(body);

      const band = new THREE.Mesh(bandGeo, whiteMat);
      band.position.y = 0.14;
      coneGroup.add(band);

      coneGroup.position.set(cx, 0.42, cz);
      this.group.add(coneGroup);

      const rbDesc = physics.rapier.RigidBodyDesc.dynamic()
        .setTranslation(cx, 0.42, cz)
        .setLinearDamping(0.5)
        .setAngularDamping(0.8);
      const rb = physics.world.createRigidBody(rbDesc);

      const colDesc = physics.rapier.ColliderDesc.cylinder(0.35, 0.21)
        .setMass(3.2)
        .setFriction(0.65)
        .setRestitution(0.25)
        .setCollisionGroups(
          makeCollisionGroups(
            COLLISION_GROUP_PROP,
            COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PLAYER | COLLISION_GROUP_PROP
          )
        );
      physics.world.createCollider(colDesc, rb);
      physics.registerDynamicProp(rb, coneGroup);
    }
  }

  public update(elapsedTime: number): void {
    // Subtle breathing glow on SIXT signage
    const pulse = 1.05 + Math.sin(elapsedTime * 1.6) * 0.12;
    for (const mat of this.glowMaterials) {
      mat.emissiveIntensity = pulse;
    }
  }
}
