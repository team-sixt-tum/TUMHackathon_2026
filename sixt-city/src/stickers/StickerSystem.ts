import * as THREE from 'three';
import { STICKER_CATALOG, StickerDefinition, stickerDimensions } from '../config/stickerConfig';
import { VehicleController } from '../vehicles/VehicleController';
import { StickerWallSpot } from '../world/GameMap';

export interface StickerPlacementTarget {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  targetLabel: string;
  vehicle: VehicleController | null;
  isGround: boolean;
}

export interface PlacedStickerResult {
  sticker: StickerDefinition;
  targetLabel: string;
  onVehicle: boolean;
}

interface PopAnimation {
  mesh: THREE.Object3D;
  age: number;
  duration: number;
  baseScale: THREE.Vector3;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const FALLBACK_UP = new THREE.Vector3(0, 0, -1);

/**
 * Manages all 3D stickers in SIXT City:
 * - Pre-placed decorative stickers on selected Munich building facades
 * - Pre-placed surface-conforming decals on selected SIXT fleet cars
 * - Interactive player placement (K wheel + Enter) with live ghost preview & slap animation
 */
export class StickerSystem {
  public readonly group = new THREE.Group();

  private readonly scene: THREE.Scene;
  private readonly mapGroup: THREE.Object3D;
  private readonly loader = new THREE.TextureLoader();
  private readonly textures = new Map<string, THREE.Texture>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly previewMaterials = new Map<string, THREE.MeshBasicMaterial>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly popAnimations: PopAnimation[] = [];
  private readonly placedMeshes: THREE.Mesh[] = [];

  private previewMesh: THREE.Mesh | null = null;
  private previewStickerId: string | null = null;
  private lastTarget: StickerPlacementTarget | null = null;
  private previewPulse = 0;

  // Reusable scratch math
  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpMat3 = new THREE.Matrix3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpBasis = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpInvRoot = new THREE.Matrix4();
  private readonly tmpInvNorm = new THREE.Matrix3();

  constructor(scene: THREE.Scene, mapGroup: THREE.Object3D) {
    this.scene = scene;
    this.mapGroup = mapGroup;
    this.group.name = 'SixtStickers';
    this.scene.add(this.group);

    // Preload all 15 sticker textures once (lightweight 512px transparent PNGs)
    for (const s of STICKER_CATALOG) {
      this.getMaterial(s);
    }
  }

  private getTexture(sticker: StickerDefinition): THREE.Texture {
    let tex = this.textures.get(sticker.id);
    if (!tex) {
      tex = this.loader.load(sticker.url);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      this.textures.set(sticker.id, tex);
    }
    return tex;
  }

  private getMaterial(sticker: StickerDefinition): THREE.MeshStandardMaterial {
    let mat = this.materials.get(sticker.id);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        map: this.getTexture(sticker),
        transparent: true,
        alphaTest: 0.08,
        roughness: 0.42,
        metalness: 0.04,
        side: THREE.FrontSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      this.materials.set(sticker.id, mat);
    }
    return mat;
  }

  private getPreviewMaterial(sticker: StickerDefinition): THREE.MeshBasicMaterial {
    let mat = this.previewMaterials.get(sticker.id);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        map: this.getTexture(sticker),
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        polygonOffsetUnits: -5,
      });
      this.previewMaterials.set(sticker.id, mat);
    }
    return mat;
  }

  /** Build tangent basis (right, up, normal) on a surface with optional roll tilt (radians) */
  private computeSurfaceBasis(
    normal: THREE.Vector3,
    rollRad: number,
    forwardHint?: THREE.Vector3
  ): { right: THREE.Vector3; up: THREE.Vector3; quat: THREE.Quaternion } {
    const n = normal.clone().normalize();
    let refUp = Math.abs(n.dot(WORLD_UP)) > 0.92 ? (forwardHint ?? FALLBACK_UP) : WORLD_UP;
    // Project refUp onto plane orthogonal to n
    const up = refUp.clone().addScaledVector(n, -refUp.dot(n));
    if (up.lengthSq() < 1e-5) up.set(0, 0, -1);
    up.normalize();
    const right = new THREE.Vector3().crossVectors(up, n).normalize();
    up.crossVectors(n, right).normalize();

    if (Math.abs(rollRad) > 1e-4) {
      const c = Math.cos(rollRad);
      const s = Math.sin(rollRad);
      const r2 = right.clone().multiplyScalar(c).addScaledVector(up, s);
      const u2 = up.clone().multiplyScalar(c).addScaledVector(right, -s);
      right.copy(r2);
      up.copy(u2);
    }

    const basis = new THREE.Matrix4().makeBasis(right, up, n);
    const quat = new THREE.Quaternion().setFromRotationMatrix(basis);
    return { right, up, quat };
  }

  /**
   * Builds a curved surface-conforming 5x5 grid decal mesh in world space by projecting
   * vertices onto the target meshes along -normal, then transforms it into `parent` local space.
   * Falls back cleanly to a flush quad if raycasts miss outer edges.
   */
  private createConformingStickerMesh(
    sticker: StickerDefinition,
    worldPoint: THREE.Vector3,
    worldNormal: THREE.Vector3,
    longestSide: number,
    rollRad: number,
    surfaceMeshes: THREE.Object3D[],
    parent: THREE.Object3D,
    surfaceOffset: number,
    forwardHint?: THREE.Vector3
  ): THREE.Mesh {
    const [w, h] = stickerDimensions(sticker, longestSide);
    const { right, up } = this.computeSurfaceBasis(worldNormal, rollRad, forwardHint);
    const n = worldNormal.clone().normalize();

    const segs = surfaceMeshes.length > 0 ? 4 : 1;
    const cols = segs + 1;
    const rows = segs + 1;

    parent.updateMatrixWorld(true);
    this.tmpInvRoot.copy(parent.matrixWorld).invert();
    this.tmpInvNorm.getNormalMatrix(this.tmpInvRoot);

    const positions = new Float32Array(cols * rows * 3);
    const normals = new Float32Array(cols * rows * 3);
    const uvs = new Float32Array(cols * rows * 2);

    const rayOrigin = new THREE.Vector3();
    const rayDir = n.clone().negate();
    const localPos = new THREE.Vector3();
    const localNorm = new THREE.Vector3();
    const hitWorldNorm = new THREE.Vector3();

    // Max allowed depth deviation from tangent plane so decals never stretch across gaps/windows
    const maxPush = Math.max(0.18, longestSide * 0.32);
    const startDist = 0.42;

    let vi = 0;
    for (let r = 0; r < rows; r++) {
      const vFrac = r / segs; // 0 bottom .. 1 top
      const vOff = (vFrac - 0.5) * h;
      for (let c = 0; c < cols; c++) {
        const uFrac = c / segs; // 0 left .. 1 right
        const uOff = (uFrac - 0.5) * w;

        // Default point on the tangent plane
        localPos
          .copy(worldPoint)
          .addScaledVector(right, uOff)
          .addScaledVector(up, vOff)
          .addScaledVector(n, surfaceOffset);
        localNorm.copy(n);

        if (surfaceMeshes.length > 0) {
          rayOrigin
            .copy(worldPoint)
            .addScaledVector(right, uOff)
            .addScaledVector(up, vOff)
            .addScaledVector(n, startDist);
          this.raycaster.set(rayOrigin, rayDir);
          this.raycaster.near = 0.01;
          this.raycaster.far = startDist + maxPush;
          const hits = this.raycaster.intersectObjects(surfaceMeshes, false);
          for (const hit of hits) {
            if (!hit.face) continue;
            hitWorldNorm
              .copy(hit.face.normal)
              .applyMatrix3(this.tmpMat3.getNormalMatrix(hit.object.matrixWorld))
              .normalize();
            // Accept surfaces facing roughly the same hemisphere as the center normal
            if (hitWorldNorm.dot(n) < 0.35) continue;
            const depthErr = Math.abs(hit.distance - startDist);
            if (depthErr <= maxPush) {
              localPos.copy(hit.point).addScaledVector(hitWorldNorm, surfaceOffset);
              localNorm.copy(hitWorldNorm);
            }
            break;
          }
        }

        // Transform into parent's local coordinate frame
        localPos.applyMatrix4(this.tmpInvRoot);
        localNorm.applyMatrix3(this.tmpInvNorm).normalize();

        positions[vi * 3] = localPos.x;
        positions[vi * 3 + 1] = localPos.y;
        positions[vi * 3 + 2] = localPos.z;
        normals[vi * 3] = localNorm.x;
        normals[vi * 3 + 1] = localNorm.y;
        normals[vi * 3 + 2] = localNorm.z;
        uvs[vi * 2] = uFrac;
        uvs[vi * 2 + 1] = vFrac;
        vi++;
      }
    }

    const indices: number[] = [];
    for (let r = 0; r < segs; r++) {
      for (let c = 0; c < segs; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const e = d + 1;
        indices.push(a, b, e, a, e, d);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeBoundingSphere();

    const mesh = new THREE.Mesh(geom, this.getMaterial(sticker));
    mesh.name = `Sticker_${sticker.id}`;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = 6;
    mesh.userData.isSticker = true;
    return mesh;
  }

  /** Collect opaque exterior paint/body meshes of a vehicle (excluding glass, wheels, interior, stickers, shadowProxy) */
  private getVehicleBodyMeshes(v: VehicleController): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    const interiorSet = new Set<THREE.Object3D>(v.visuals.interiorParts ?? []);
    const wheelSet = new Set<THREE.Object3D>(v.visuals.wheelNodes);
    const stickerGrp = v.visuals.root.userData.stickerGroup as THREE.Object3D | undefined;

    v.visuals.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!obj.visible) return;
      if (obj === v.visuals.shadowProxy) return;
      if (obj.userData.isSticker) return;

      for (let p: THREE.Object3D | null = obj; p && p !== v.visuals.root; p = p.parent) {
        if (!p.visible) return;
        if (p === v.upgrades.object || p === stickerGrp) return;
        if (interiorSet.has(p) || wheelSet.has(p) || p.userData.interior) return;
      }

      const name = obj.name.toLowerCase();
      if (
        name.includes('wheel') ||
        name.includes('tire') ||
        name.includes('tyre') ||
        name.includes('rim') ||
        name.includes('glass') ||
        name.includes('window') ||
        name.includes('windshield') ||
        name.includes('plate')
      ) {
        return;
      }

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      if (mats.some((m) => m && m.transparent)) return;
      out.push(obj);
    });
    return out;
  }

  private getOrCreateVehicleStickerGroup(v: VehicleController): THREE.Group {
    let grp = v.visuals.root.userData.stickerGroup as THREE.Group | undefined;
    if (!grp) {
      grp = new THREE.Group();
      grp.name = 'VehicleStickers';
      v.visuals.root.add(grp);
      v.visuals.root.userData.stickerGroup = grp;
    }
    return grp;
  }

  /** Collect raycastable building & landmark meshes from the map */
  private getMapWallMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    this.mapGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!obj.visible) return;
      if (obj.userData.isSticker) return;
      if (obj.userData.isBuilding || obj.userData.isLandmark || obj.userData.isSixtPopup) {
        out.push(obj);
      }
    });
    return out;
  }

  /**
   * Pre-place tasteful, clearly visible stickers on selected street-facing house facades
   * around Munich (especially near the SIXT station, Ludwigstraße, LMU/Siegestor, and Altstadt).
   */
  public placeMapHouseStickers(spots: StickerWallSpot[]): number {
    if (spots.length === 0) return 0;
    const wallMeshes = this.getMapWallMeshes();
    this.mapGroup.updateMatrixWorld(true);

    let placed = 0;
    for (let i = 0; i < spots.length; i++) {
      const spot = spots[i];
      const sticker = STICKER_CATALOG[(i * 4 + 1) % STICKER_CATALOG.length];
      // Verify exact rendered wall plane via raycast from 1.6m outside the wall
      const n = new THREE.Vector3(spot.nx, 0, spot.nz).normalize();
      const targetPt = new THREE.Vector3(spot.x, spot.y, spot.z);
      const rayStart = targetPt.clone().addScaledVector(n, 1.8);
      const rayDir = n.clone().negate();

      let finalPt = targetPt;
      let finalNorm = n;

      if (wallMeshes.length > 0) {
        this.raycaster.set(rayStart, rayDir);
        this.raycaster.near = 0.05;
        this.raycaster.far = 3.2;
        const hits = this.raycaster.intersectObjects(wallMeshes, false);
        let matched = false;
        for (const h of hits) {
          if (!h.face) continue;
          const fn = h.face.normal
            .clone()
            .applyMatrix3(this.tmpMat3.getNormalMatrix(h.object.matrixWorld))
            .normalize();
          if (fn.dot(n) > 0.55 && Math.abs(fn.y) < 0.25) {
            finalPt = h.point.clone();
            finalNorm = fn;
            matched = true;
            break;
          }
        }
        if (!matched) continue; // skip if wall is occluded or missing in rendered geometry
      }

      // Slight natural tilt (-7° .. +7°) and tasteful scale
      const seed = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
      const frac = seed - Math.floor(seed);
      const roll = (frac - 0.5) * 0.22;
      const size = sticker.wallSize * (spot.scale ?? 1.0);

      const mesh = this.createConformingStickerMesh(
        sticker,
        finalPt,
        finalNorm,
        size,
        roll,
        [], // flat building walls don't need 25-ray subdivision
        this.group,
        0.032
      );
      this.group.add(mesh);
      this.placedMeshes.push(mesh);
      placed++;
    }
    return placed;
  }

  /**
   * Pre-place tasteful stickers on a curated subset of SIXT fleet cars (not too many:
   * ~7 cars with 1-2 clearly visible stickers on doors, rear deck, or hood).
   */
  public placeFleetCarStickers(vehicles: VehicleController[]): number {
    const fleet = vehicles.filter((v) => !v.config.isPolice);
    if (fleet.length === 0) return 0;

    // Pick ~7 well-distributed cars (including 4 right in the hero showroom row so they're immediately visible!)
    const pickedIndices = [0, 1, 3, 5, 7, 10, 13].filter((i) => i < fleet.length);
    type PanelSpec = {
      originLocal: [number, number, number];
      dirLocal: [number, number, number];
      hintLocal?: [number, number, number];
      stickerIdx: number;
      roll: number;
      sizeScale: number;
    };

    let placed = 0;
    for (let k = 0; k < pickedIndices.length; k++) {
      const v = fleet[pickedIndices[k]];
      const [cw, ch, cl] = v.config.chassisDimensions;
      const bodyMeshes = this.getVehicleBodyMeshes(v);
      if (bodyMeshes.length === 0) continue;

      v.visuals.root.updateMatrixWorld(true);
      const stickerGroup = this.getOrCreateVehicleStickerGroup(v);

      // 1-2 well-placed spots per selected car (side door facing the pavement + rear or hood)
      const panels: PanelSpec[] = [];
      const primarySticker = (k * 3) % STICKER_CATALOG.length;
      const secondarySticker = (k * 3 + 6) % STICKER_CATALOG.length;

      // Side door panel (faces the SIXT pavement / player!)
      const sideSign = k % 2 === 0 ? 1 : -1;
      panels.push({
        originLocal: [sideSign * (cw * 0.5 + 1.4), ch * 0.02, -cl * 0.04],
        dirLocal: [-sideSign, 0, 0],
        stickerIdx: primarySticker,
        roll: (k % 2 === 0 ? 1 : -1) * 0.07,
        sizeScale: 1.0,
      });

      // Every other selected car also gets a second sticker on the hood or rear deck
      if (k % 2 === 0) {
        panels.push({
          originLocal: [cw * 0.14, ch * 0.5 + 1.6, cl * 0.30],
          dirLocal: [0, -1, 0],
          hintLocal: [0, 0, -1],
          stickerIdx: secondarySticker,
          roll: -0.09,
          sizeScale: 1.05,
        });
      } else if (k === 1 || k === 5) {
        panels.push({
          originLocal: [-cw * 0.22, ch * 0.06, -(cl * 0.5 + 1.4)],
          dirLocal: [0, 0, 1],
          stickerIdx: secondarySticker,
          roll: 0.05,
          sizeScale: 0.82,
        });
      }

      const rootWorldQuat = v.visuals.root.getWorldQuaternion(new THREE.Quaternion());
      for (const panel of panels) {
        const sticker = STICKER_CATALOG[panel.stickerIdx];
        const worldOrigin = new THREE.Vector3(...panel.originLocal).applyMatrix4(v.visuals.root.matrixWorld);
        const worldDir = new THREE.Vector3(...panel.dirLocal).applyQuaternion(rootWorldQuat).normalize();

        this.raycaster.set(worldOrigin, worldDir);
        this.raycaster.near = 0.05;
        this.raycaster.far = 3.2;
        const hits = this.raycaster.intersectObjects(bodyMeshes, false);
        const hit = hits.find((h) => {
          if (!h.face) return false;
          const fn = h.face.normal
            .clone()
            .applyMatrix3(this.tmpMat3.getNormalMatrix(h.object.matrixWorld))
            .normalize();
          return fn.dot(worldDir) < -0.45;
        });
        if (!hit || !hit.face) continue;

        const worldNormal = hit.face.normal
          .clone()
          .applyMatrix3(this.tmpMat3.getNormalMatrix(hit.object.matrixWorld))
          .normalize();
        const hint = panel.hintLocal
          ? new THREE.Vector3(...panel.hintLocal).applyQuaternion(rootWorldQuat).normalize()
          : undefined;

        const mesh = this.createConformingStickerMesh(
          sticker,
          hit.point,
          worldNormal,
          sticker.carSize * panel.sizeScale,
          panel.roll,
          bodyMeshes,
          stickerGroup,
          0.011,
          hint
        );
        stickerGroup.add(mesh);
        this.placedMeshes.push(mesh);
        placed++;
      }
    }
    return placed;
  }

  /**
   * Finds the best surface in front of the player character to stick a sticker onto:
   * 1. Camera look ray (from slightly ahead of player/camera) up to 11m against nearby cars & building walls
   * 2. Character chest-height forward ray up to 6m (when standing right in front of a wall or car)
   * 3. Fallback: pavement/ground right in front of the player
   */
  public findPlacementTarget(
    camera: THREE.Camera,
    characterPos: THREE.Vector3,
    characterYaw: number,
    vehicles: VehicleController[]
  ): StickerPlacementTarget {
    // Gather nearby vehicles (within 18m) for fast raycasting
    const nearbyVehicles: Array<{ v: VehicleController; meshes: THREE.Mesh[] }> = [];
    const vehPos = new THREE.Vector3();
    for (const v of vehicles) {
      v.getPosition(vehPos);
      if (vehPos.distanceToSquared(characterPos) <= 18 * 18) {
        const meshes = this.getVehicleBodyMeshes(v);
        if (meshes.length > 0) nearbyVehicles.push({ v, meshes });
      }
    }

    const wallMeshes = this.getMapWallMeshes();
    const charFwd = new THREE.Vector3(Math.sin(characterYaw), 0, Math.cos(characterYaw)).normalize();
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir).normalize();

    const castAgainstTargets = (
      origin: THREE.Vector3,
      dir: THREE.Vector3,
      maxDist: number
    ): StickerPlacementTarget | null => {
      let bestDist = maxDist;
      let best: StickerPlacementTarget | null = null;

      // 1. Check nearby vehicles
      this.raycaster.set(origin, dir);
      this.raycaster.near = 0.08;
      this.raycaster.far = bestDist;
      for (const entry of nearbyVehicles) {
        const hits = this.raycaster.intersectObjects(entry.meshes, false);
        for (const hit of hits) {
          if (!hit.face || hit.distance >= bestDist) continue;
          // Ensure surface is within reasonable reach of character (< 9m)
          if (hit.point.distanceTo(characterPos) > 9.5) continue;
          const n = hit.face.normal
            .clone()
            .applyMatrix3(this.tmpMat3.getNormalMatrix(hit.object.matrixWorld))
            .normalize();
          if (n.dot(dir) > -0.2) continue;
          bestDist = hit.distance;
          best = {
            point: hit.point.clone(),
            normal: n,
            targetLabel: entry.v.config.displayName,
            vehicle: entry.v,
            isGround: false,
          };
          break;
        }
      }

      // 2. Check building walls / landmarks / SIXT stand
      if (wallMeshes.length > 0) {
        this.raycaster.set(origin, dir);
        this.raycaster.near = 0.08;
        this.raycaster.far = bestDist;
        const hits = this.raycaster.intersectObjects(wallMeshes, false);
        for (const hit of hits) {
          if (!hit.face || hit.distance >= bestDist) continue;
          if (hit.point.distanceTo(characterPos) > 10.5) continue;
          const n = hit.face.normal
            .clone()
            .applyMatrix3(this.tmpMat3.getNormalMatrix(hit.object.matrixWorld))
            .normalize();
          if (n.dot(dir) > -0.15) continue;
          // Keep vertical walls & angled surfaces cleanly above ground
          if (hit.point.y < 0.25 || hit.point.y > 7.5) continue;
          bestDist = hit.distance;
          const label = hit.object.userData.isSixtPopup
            ? 'SIXT Station'
            : hit.object.userData.isLandmark
              ? 'München Wahrzeichen'
              : 'Hauswand';
          best = {
            point: hit.point.clone(),
            normal: n,
            targetLabel: label,
            vehicle: null,
            isGround: false,
          };
          break;
        }
      }

      return best;
    };

    // Pass 1: Ray from character's chest in the horizontal/angled camera aim direction (third-person friendly!)
    const chestOrigin = new THREE.Vector3(characterPos.x, characterPos.y + 0.42, characterPos.z);
    const camHit = castAgainstTargets(chestOrigin, camDir, 9.5);
    if (camHit) return camHit;

    // Pass 2: Horizontal ray straight in front of the character's facing direction (ideal when walking up to a wall/car)
    const fwdHit = castAgainstTargets(chestOrigin, charFwd, 6.0);
    if (fwdHit) return fwdHit;

    // Pass 3: Slightly angled fan around character facing (+/- 25 deg) so standing diagonally near a car/wall still snaps nicely
    for (const ang of [0.35, -0.35, 0.7, -0.7]) {
      const fanDir = charFwd.clone().applyAxisAngle(WORLD_UP, ang);
      const fanHit = castAgainstTargets(chestOrigin, fanDir, 4.2);
      if (fanHit) return fanHit;
    }

    // Pass 4: Ray from actual camera center (for aiming slightly higher on a facade)
    const eyeHit = castAgainstTargets(camera.position.clone(), camDir, 13.0);
    if (eyeHit) return eyeHit;

    // Pass 5: Open space fallback -> stick cleanly onto the street/pavement right in front of the character
    const groundPt = new THREE.Vector3(
      characterPos.x + charFwd.x * 1.45,
      Math.max(0.015, characterPos.y - 0.83),
      characterPos.z + charFwd.z * 1.45
    );
    return {
      point: groundPt,
      normal: WORLD_UP.clone(),
      targetLabel: 'Boden',
      vehicle: null,
      isGround: true,
    };
  }

  /**
   * Updates the subtle live 3D sticker ghost preview while the K sticker wheel is open,
   * and advances pop-in animations on newly placed stickers.
   */
  public update(
    dt: number,
    wheelOpen: boolean,
    selectedIndex: number,
    camera: THREE.Camera,
    characterPos: THREE.Vector3,
    characterYaw: number,
    vehicles: VehicleController[]
  ): string | null {
    // Advance slap pop-in animations
    for (let i = this.popAnimations.length - 1; i >= 0; i--) {
      const anim = this.popAnimations[i];
      anim.age += dt;
      const t = Math.min(1, anim.age / anim.duration);
      // Snappy overshoot spring: 1.32 -> 0.96 -> 1.0
      const s = t < 0.55
        ? THREE.MathUtils.lerp(1.32, 0.95, t / 0.55)
        : THREE.MathUtils.lerp(0.95, 1.0, (t - 0.55) / 0.45);
      anim.mesh.scale.copy(anim.baseScale).multiplyScalar(s);
      if (t >= 1) {
        anim.mesh.scale.copy(anim.baseScale);
        this.popAnimations.splice(i, 1);
      }
    }

    if (!wheelOpen) {
      if (this.previewMesh) this.previewMesh.visible = false;
      this.lastTarget = null;
      return null;
    }

    const sticker = STICKER_CATALOG[selectedIndex] ?? STICKER_CATALOG[0];
    if (!sticker) return null;

    const target = this.findPlacementTarget(camera, characterPos, characterYaw, vehicles);
    this.lastTarget = target;

    const size = target.vehicle ? sticker.carSize * 1.15 : sticker.playerSize;
    const [w, h] = stickerDimensions(sticker, size);

    if (!this.previewMesh) {
      this.previewMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        this.getPreviewMaterial(sticker)
      );
      this.previewMesh.name = 'StickerPreviewGhost';
      this.previewMesh.renderOrder = 12;
      this.previewMesh.userData.isSticker = true;
      this.group.add(this.previewMesh);
      this.previewStickerId = sticker.id;
    } else if (this.previewStickerId !== sticker.id) {
      this.previewMesh.material = this.getPreviewMaterial(sticker);
      this.previewStickerId = sticker.id;
    }

    this.previewPulse += dt * 4.5;
    const pulse = 1 + Math.sin(this.previewPulse) * 0.035;
    const previewMat = this.previewMesh.material as THREE.MeshBasicMaterial;
    previewMat.opacity = 0.68 + Math.sin(this.previewPulse) * 0.14;

    const fwdHint = target.isGround
      ? new THREE.Vector3(Math.sin(characterYaw), 0, Math.cos(characterYaw))
      : undefined;
    const { quat } = this.computeSurfaceBasis(target.normal, 0, fwdHint);

    this.previewMesh.visible = true;
    this.previewMesh.position.copy(target.point).addScaledVector(target.normal, target.vehicle ? 0.035 : 0.055);
    this.previewMesh.quaternion.copy(quat);
    this.previewMesh.scale.set(w * pulse, h * pulse, 1);

    return target.targetLabel;
  }

  /**
   * Stamps the selected sticker onto the targeted surface (house wall, car body, SIXT stand, or pavement).
   */
  public placePlayerSticker(
    selectedIndex: number,
    camera: THREE.Camera,
    characterPos: THREE.Vector3,
    characterYaw: number,
    vehicles: VehicleController[]
  ): PlacedStickerResult | null {
    const sticker = STICKER_CATALOG[selectedIndex] ?? STICKER_CATALOG[0];
    if (!sticker) return null;

    const target =
      this.lastTarget ?? this.findPlacementTarget(camera, characterPos, characterYaw, vehicles);

    const charFwd = new THREE.Vector3(Math.sin(characterYaw), 0, Math.cos(characterYaw)).normalize();
    const smallTilt = (Math.random() - 0.5) * 0.14;

    let mesh: THREE.Mesh;
    if (target.vehicle) {
      const bodyMeshes = this.getVehicleBodyMeshes(target.vehicle);
      const stickerGroup = this.getOrCreateVehicleStickerGroup(target.vehicle);
      const hint = target.normal.y > 0.7 ? charFwd : undefined;
      mesh = this.createConformingStickerMesh(
        sticker,
        target.point,
        target.normal,
        sticker.carSize * 1.15,
        smallTilt,
        bodyMeshes,
        stickerGroup,
        0.012,
        hint
      );
      stickerGroup.add(mesh);
    } else {
      const hint = target.isGround ? charFwd : undefined;
      mesh = this.createConformingStickerMesh(
        sticker,
        target.point,
        target.normal,
        sticker.playerSize,
        smallTilt,
        [],
        this.group,
        target.isGround ? 0.022 : 0.035,
        hint
      );
      this.group.add(mesh);
    }

    // Center the geometry around its local pivot so the pop-in spring scales cleanly in place!
    mesh.geometry.computeBoundingBox();
    if (mesh.geometry.boundingBox) {
      const center = new THREE.Vector3();
      mesh.geometry.boundingBox.getCenter(center);
      mesh.geometry.translate(-center.x, -center.y, -center.z);
      mesh.position.copy(center);
    }

    this.placedMeshes.push(mesh);
    this.popAnimations.push({
      mesh,
      age: 0,
      duration: 0.24,
      baseScale: mesh.scale.clone(),
    });

    return {
      sticker,
      targetLabel: target.targetLabel,
      onVehicle: target.vehicle !== null,
    };
  }

  public getPlacedCount(): number {
    return this.placedMeshes.length;
  }

  public dispose(): void {
    for (const m of this.placedMeshes) {
      m.removeFromParent();
      m.geometry.dispose();
    }
    this.placedMeshes.length = 0;
    if (this.previewMesh) {
      this.previewMesh.removeFromParent();
      this.previewMesh.geometry.dispose();
      this.previewMesh = null;
    }
    for (const mat of this.materials.values()) mat.dispose();
    for (const mat of this.previewMaterials.values()) mat.dispose();
    for (const tex of this.textures.values()) tex.dispose();
    this.materials.clear();
    this.previewMaterials.clear();
    this.textures.clear();
    this.group.removeFromParent();
  }
}
