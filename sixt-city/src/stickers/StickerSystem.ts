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

/** Triangles of the aimed-at object around the aim point, copied into one small world-space mesh */
interface SurfacePatch {
  mesh: THREE.Mesh;
  source: THREE.Object3D;
  instanceId: number | undefined;
  center: THREE.Vector3;
  radius: number;
  vehicle: VehicleController | null;
  label: string;
}

/** Result of analysing the surface in view: where and how big the sticker sits */
interface StickerPlan {
  sticker: StickerDefinition;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  size: number;
  forwardHint: THREE.Vector3 | undefined;
  patch: SurfacePatch | null;
  vehicle: VehicleController | null;
  label: string;
  /** false: no spot where the sticker lies flat enough (preview turns red, Enter does nothing) */
  fits: boolean;
}

/** how far from the character a sticker can be slapped on (m) */
const STICKER_REACH = 8;
/** aim + surface analysis rate while the wheel is open (s) */
const ANALYSE_INTERVAL = 1 / 10;
/** candidate objects around the character are re-collected this often (s) */
const CANDIDATE_INTERVAL = 0.5;
/** sizes tried, largest first, until the sticker lies fully on the surface */
const FIT_SCALES = [1, 0.84, 0.7, 0.58, 0.47, 0.38, 0.3];
/** extra mini sizes for slim props (lamp posts, poles, thin trunks); cars keep the sizes above */
const SLIM_FIT_SCALES = [...FIT_SCALES, 0.24, 0.19, 0.15];
/** shifts tried at every size (in sticker widths / heights) */
const FIT_SHIFTS: Array<[number, number]> = [
  [0, 0], [0.22, 0], [-0.22, 0], [0, 0.22], [0, -0.22], [0.2, 0.2], [-0.2, 0.2], [0.2, -0.2], [-0.2, -0.2],
  [0, 0.45], [0, -0.45], [0.45, 0], [-0.45, 0],
];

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
  private plan: StickerPlan | null = null;
  private debugTimes: Record<string, number> = {};
  /** last full-scene aim ray (ms timestamp); in between, aiming at the same spot only tests the patch */
  private lastGlobalAim = 0;
  private analyseTimer = 0;
  private candidateTimer = 0;
  private candidates: THREE.Object3D[] = [];
  private patch: SurfacePatch | null = null;
  private readonly patchMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  private readonly invalidTint = new THREE.Color(1, 0.35, 0.35);
  private readonly validTint = new THREE.Color(1, 1, 1);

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
    forwardHint?: THREE.Vector3,
    gridSegments = 4
  ): THREE.Mesh {
    const [w, h] = stickerDimensions(sticker, longestSide);
    const { right, up } = this.computeSurfaceBasis(worldNormal, rollRad, forwardHint);
    const n = worldNormal.clone().normalize();

    const segs = surfaceMeshes.length > 0 ? gridSegments : 1;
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

  /** Paint AND glass of a car (windows take stickers too); no wheels, interior, plates or stickers */
  private getVehicleSurfaceMeshes(v: VehicleController): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    const interiorSet = new Set<THREE.Object3D>(v.visuals.interiorParts ?? []);
    const wheelSet = new Set<THREE.Object3D>(v.visuals.wheelNodes);
    const stickerGrp = v.visuals.root.userData.stickerGroup as THREE.Object3D | undefined;
    v.visuals.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible || obj === v.visuals.shadowProxy || obj.userData.isSticker) return;
      for (let p: THREE.Object3D | null = obj; p && p !== v.visuals.root; p = p.parent) {
        if (!p.visible || p === v.upgrades.object || p === stickerGrp) return;
        if (interiorSet.has(p) || wheelSet.has(p) || p.userData.interior) return;
      }
      const name = obj.name.toLowerCase();
      if (/wheel|tire|tyre|rim|plate/.test(name)) return;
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
      this.plan = null;
      this.analyseTimer = 0;
      return null;
    }

    const sticker = STICKER_CATALOG[selectedIndex] ?? STICKER_CATALOG[0];
    if (!sticker) return null;

    this.candidateTimer -= dt;
    if (this.candidateTimer <= 0 || this.candidates.length === 0) {
      this.candidateTimer = CANDIDATE_INTERVAL;
      this.collectCandidates(characterPos, vehicles);
    }

    this.analyseTimer -= dt;
    const stickerChanged = this.plan?.sticker.id !== sticker.id;
    if (this.analyseTimer <= 0 || stickerChanged) {
      this.analyseTimer = ANALYSE_INTERVAL;
      const plan = this.analyse(sticker, camera, characterPos, characterYaw, vehicles);
      const moved =
        !this.plan ||
        stickerChanged ||
        plan.fits !== this.plan.fits ||
        Math.abs(plan.size - this.plan.size) > 1e-3 ||
        plan.point.distanceToSquared(this.plan.point) > 0.012 * 0.012 ||
        plan.normal.dot(this.plan.normal) < 0.999;
      this.plan = plan;
      if (moved) this.rebuildPreview(plan);
    }

    if (this.previewMesh && this.plan) {
      this.previewPulse += dt * 4.5;
      const mat = this.previewMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = (this.plan.fits ? 0.72 : 0.45) + Math.sin(this.previewPulse) * 0.12;
      // no surface under the (invisible) aim ray: no ghost floating in the air, the crosshair turns red
      this.previewMesh.visible = this.plan.patch !== null;
    }
    return this.plan ? this.plan.label : null;
  }

  /** null while the wheel is closed; false: the sticker does not fit where the laser points */
  public planFits(): boolean | null {
    return this.plan ? this.plan.fits : null;
  }

  // ---- dynamic surface analysis ------------------------------------------------------------

  /** Everything near the character a sticker could go on (cars get their paint meshes only) */
  private collectCandidates(characterPos: THREE.Vector3, vehicles: VehicleController[]): void {
    const out: THREE.Object3D[] = [];
    const vehicleRoots = new Set<THREE.Object3D>();
    const vPos = new THREE.Vector3();
    for (const v of vehicles) {
      vehicleRoots.add(v.visuals.root);
      v.getPosition(vPos);
      if (vPos.distanceTo(characterPos) < STICKER_REACH + 6) out.push(...this.getVehicleSurfaceMeshes(v));
    }
    const sphere = new THREE.Sphere();
    const visit = (obj: THREE.Object3D) => {
      if (!obj.visible || obj === this.group || vehicleRoots.has(obj)) return;
      if (obj.name === 'PlayerCharacter' || obj.userData.isSticker) return;
      if (obj instanceof THREE.SkinnedMesh) return; // NPCs, officers: they walk away
      if (obj instanceof THREE.Mesh && !(obj instanceof THREE.SkinnedMesh)) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const seeThrough = mats.some((m) => !m || (m.transparent && m.opacity < 0.95) || !m.visible);
        const geo = obj.geometry as THREE.BufferGeometry;
        if (!seeThrough && geo?.getAttribute('position')) {
          // instanced trees, palms, lamps: the geometry's own sphere sits at the origin of one
          // instance; only the mesh's sphere over all instances says where they really stand
          let local: THREE.Sphere | null = null;
          if (obj instanceof THREE.InstancedMesh) {
            if (!obj.boundingSphere) obj.computeBoundingSphere();
            local = obj.boundingSphere;
          } else {
            if (!geo.boundingSphere) geo.computeBoundingSphere();
            local = geo.boundingSphere;
          }
          if (local) {
            sphere.copy(local).applyMatrix4(obj.matrixWorld);
            // the ground counts (huge plane), the sky dome does not
            const isSky = /sky/i.test(obj.name) || mats.some((m) => m && m.side === THREE.BackSide);
            if (!isSky && sphere.distanceToPoint(characterPos) < STICKER_REACH + 2) out.push(obj);
          }
        }
      }
      for (const c of obj.children) visit(c);
    };
    visit(this.scene);
    this.candidates = out;
  }

  private vehicleOf(obj: THREE.Object3D, vehicles: VehicleController[]): VehicleController | null {
    for (let p: THREE.Object3D | null = obj; p; p = p.parent) {
      for (const v of vehicles) if (v.visuals.root === p) return v;
    }
    return null;
  }

  private labelOf(obj: THREE.Object3D, vehicle: VehicleController | null, normal: THREE.Vector3): string {
    if (vehicle) return vehicle.config.displayName;
    for (let p: THREE.Object3D | null = obj; p; p = p.parent) {
      if (typeof p.userData.stickerLabel === 'string') return p.userData.stickerLabel;
      if (/brunnen|fountain/i.test(p.name)) return 'Brunnen';
      if (p.userData.isSixtPopup) return 'SIXT Station';
      if (p.userData.isLandmark) return 'München Wahrzeichen';
      if (p.userData.isBuilding) return 'Hauswand';
    }
    return normal.y > 0.8 ? 'Boden' : 'Objekt';
  }

  /** world-space normal of a hit, flipped to face the ray */
  private hitNormal(hit: THREE.Intersection, rayDir: THREE.Vector3): THREE.Vector3 {
    const n = new THREE.Vector3(0, 1, 0);
    if (hit.face) {
      n.copy(hit.face.normal);
      const m = new THREE.Matrix4().copy(hit.object.matrixWorld);
      if (hit.instanceId !== undefined && hit.object instanceof THREE.InstancedMesh) {
        const im = new THREE.Matrix4();
        hit.object.getMatrixAt(hit.instanceId, im);
        m.multiply(im);
      }
      n.applyMatrix3(this.tmpMat3.getNormalMatrix(m)).normalize();
    }
    if (n.dot(rayDir) > 0) n.negate();
    return n;
  }

  /** Copies the triangles of the hit object(s) within `radius` of the hit into a small world-space mesh */
  private buildPatch(hit: THREE.Intersection, radius: number, vehicle: VehicleController | null, label: string): SurfacePatch {
    const sources: Array<{ obj: THREE.Mesh; matrix: THREE.Matrix4 }> = [];
    if (vehicle) {
      // stickers on cars may run across panels: take every paint mesh of the car
      for (const m of this.getVehicleSurfaceMeshes(vehicle)) sources.push({ obj: m, matrix: m.matrixWorld });
    } else if (hit.object instanceof THREE.Mesh) {
      const matrix = new THREE.Matrix4().copy(hit.object.matrixWorld);
      if (hit.instanceId !== undefined && hit.object instanceof THREE.InstancedMesh) {
        const im = new THREE.Matrix4();
        hit.object.getMatrixAt(hit.instanceId, im);
        matrix.multiply(im);
      }
      sources.push({ obj: hit.object, matrix });
    }
    const tri = new THREE.Triangle();
    const closest = new THREE.Vector3();
    const out: number[] = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const inv = new THREE.Matrix4();
    const localHit = new THREE.Vector3();
    const scaleV = new THREE.Vector3();
    for (const { obj, matrix } of sources) {
      const geo = obj.geometry as THREE.BufferGeometry;
      const pos = geo.getAttribute('position');
      if (!pos) continue;
      // work in the object's own space: cheap box test first, exact test only for what is close
      inv.copy(matrix).invert();
      localHit.copy(hit.point).applyMatrix4(inv);
      scaleV.setFromMatrixScale(matrix);
      const lr = radius / Math.max(1e-6, Math.min(scaleV.x, scaleV.y, scaleV.z));
      const hx = localHit.x, hy = localHit.y, hz = localHit.z;
      const index = geo.getIndex();
      const count = index ? index.count : pos.count;
      const arr = pos.array as ArrayLike<number>;
      const stride = (pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? 0 : pos.itemSize;
      const getV = (i: number, v: THREE.Vector3) => (stride ? v.set(arr[i * stride], arr[i * stride + 1], arr[i * stride + 2]) : v.fromBufferAttribute(pos, i));
      for (let i = 0; i + 2 < count; i += 3) {
        const ia = index ? index.getX(i) : i;
        const ib = index ? index.getX(i + 1) : i + 1;
        const ic = index ? index.getX(i + 2) : i + 2;
        getV(ia, a);
        getV(ib, b);
        getV(ic, c);
        if (Math.min(a.x, b.x, c.x) > hx + lr || Math.max(a.x, b.x, c.x) < hx - lr) continue;
        if (Math.min(a.y, b.y, c.y) > hy + lr || Math.max(a.y, b.y, c.y) < hy - lr) continue;
        if (Math.min(a.z, b.z, c.z) > hz + lr || Math.max(a.z, b.z, c.z) < hz - lr) continue;
        tri.set(a, b, c);
        tri.closestPointToPoint(localHit, closest);
        if (closest.distanceToSquared(localHit) > lr * lr) continue;
        a.applyMatrix4(matrix);
        b.applyMatrix4(matrix);
        c.applyMatrix4(matrix);
        out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, this.patchMaterial);
    mesh.updateMatrixWorld(true);
    return { mesh, source: hit.object, instanceId: hit.instanceId, center: hit.point.clone(), radius, vehicle, label };
  }

  /** share of probe points (grid over the sticker) that land on the surface close to its plane */
  private coverage(
    patch: THREE.Mesh,
    center: THREE.Vector3,
    n: THREE.Vector3,
    right: THREE.Vector3,
    up: THREE.Vector3,
    w: number,
    h: number,
    grid: number,
    needAll = false
  ): number {
    const tol = Math.max(0.035, Math.min(w, h) * 0.2);
    const start = 0.3;
    const dir = n.clone().negate();
    const o = new THREE.Vector3();
    let ok = 0;
    for (let r = 0; r < grid; r++) {
      for (let c = 0; c < grid; c++) {
        const u = (c / (grid - 1) - 0.5) * w * 0.94;
        const v = (r / (grid - 1) - 0.5) * h * 0.94;
        o.copy(center).addScaledVector(right, u).addScaledVector(up, v).addScaledVector(n, start);
        this.raycaster.set(o, dir);
        this.raycaster.near = 0;
        this.raycaster.far = start + tol;
        const hit = this.raycaster.intersectObject(patch, false)[0];
        if (!hit || Math.abs(hit.distance - start) > tol || this.hitNormal(hit, dir).dot(n) < 0.55) {
          if (needAll) return 0;
          continue;
        }
        ok++;
      }
    }
    return ok / (grid * grid);
  }

  /** Finds what the player looks at and works out the best spot, size and angle for the sticker */
  private analyse(
    sticker: StickerDefinition,
    camera: THREE.Camera,
    characterPos: THREE.Vector3,
    characterYaw: number,
    vehicles: VehicleController[]
  ): StickerPlan {
    const camDir = camera.getWorldDirection(new THREE.Vector3()).normalize();
    void characterYaw; // aiming follows the camera (the body turns with it)
    const chest = new THREE.Vector3(characterPos.x, characterPos.y + 0.42, characterPos.z);

    const cast = (origin: THREE.Vector3, dir: THREE.Vector3, far: number, near = 0.05): THREE.Intersection | null => {
      this.raycaster.set(origin, dir);
      this.raycaster.near = near;
      this.raycaster.far = far;
      // first surface the laser meets, near or far (too far is reported, not skipped)
      return this.raycaster.intersectObjects(this.candidates, false)[0] ?? null;
    };
    // cheap path: still looking at the current patch -> no full-scene ray (big merged city meshes are slow)
    const now = performance.now();
    const rayDir = camDir;
    let hit: THREE.Intersection | null = null;
    let fromPatch = false;
    // third person: only what lies beyond the character counts (not the car the camera is pressed against)
    const toChar = chest.clone().sub(camera.position).dot(camDir);
    const near = Math.max(0.05, toChar - 0.6);
    const far = STICKER_REACH + camera.position.distanceTo(characterPos);
    if (this.patch && now - this.lastGlobalAim < 300) {
      this.raycaster.set(camera.position, camDir);
      this.raycaster.near = near;
      this.raycaster.far = far;
      const h = this.raycaster.intersectObject(this.patch.mesh, false)[0];
      if (h && h.point.distanceTo(this.patch.center) < this.patch.radius * 0.6 && h.point.distanceTo(characterPos) <= STICKER_REACH) {
        hit = { ...h, object: this.patch.source, instanceId: this.patch.instanceId };
        fromPatch = true;
      }
    }
    if (!hit) {
      this.lastGlobalAim = now;
      hit = cast(camera.position, camDir, far + 25, near);
      if (hit && hit.point.distanceTo(characterPos) > STICKER_REACH) {
        const vehicleFar = this.vehicleOf(hit.object, vehicles);
        const nFar = this.hitNormal(hit, camDir);
        return {
          sticker,
          point: hit.point.clone(),
          normal: nFar,
          size: sticker.playerSize * 0.5,
          forwardHint: undefined,
          patch: null,
          vehicle: null,
          label: `${this.labelOf(hit.object, vehicleFar, nFar)}: zu weit weg, näher ran`,
          fits: false,
        };
      }
    }

    const baseSize = (vehicle: VehicleController | null) => (vehicle ? sticker.carSize * 1.15 : sticker.playerSize);

    if (!hit) {
      // the aim ray hits nothing: crosshair red, Enter does nothing
      const toEyes = Math.max(0, chest.clone().sub(camera.position).dot(camDir));
      const point = camera.position.clone().addScaledVector(camDir, toEyes + STICKER_REACH * 0.8);
      return {
        sticker,
        point,
        normal: camDir.clone().negate(),
        size: baseSize(null) * 0.5,
        forwardHint: undefined,
        patch: null,
        vehicle: null,
        label: 'Kein Ziel',
        fits: false,
      };
    }

    const vehicle = fromPatch ? this.patch!.vehicle : this.vehicleOf(hit.object, vehicles);
    const n0 = fromPatch ? this.hitNormal({ ...hit, object: this.patch!.mesh, instanceId: undefined }, rayDir) : this.hitNormal(hit, rayDir);
    const size0 = baseSize(vehicle);
    const label = fromPatch ? this.patch!.label : this.labelOf(hit.object, vehicle, n0);

    // surface patch around the aim point (rebuilt when the aim leaves the old one)
    // just enough for the largest sticker plus the largest shift
    const radius = size0 * 0.95 + 0.08;
    const p = this.patch;
    if (!p || p.source !== hit.object || p.instanceId !== hit.instanceId || p.center.distanceTo(hit.point) > radius * 0.35) {
      p?.mesh.geometry.dispose();
      this.patch = this.buildPatch(hit, radius, vehicle, label);
    }
    const patch = this.patch!;

    // averaged normal over the sticker footprint: smooths out bevels, bolts and noisy facades
    const avg = n0.clone();
    {
      const { right, up } = this.computeSurfaceBasis(n0, 0, camDir);
      const dir = n0.clone().negate();
      const o = new THREE.Vector3();
      for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 1], [0, -1], [1, 0], [-1, 0]]) {
        o.copy(hit.point).addScaledVector(right, u * size0 * 0.25).addScaledVector(up, v * size0 * 0.25).addScaledVector(n0, 0.25);
        this.raycaster.set(o, dir);
        this.raycaster.near = 0;
        this.raycaster.far = 0.25 + size0 * 0.3;
        const h = this.raycaster.intersectObject(patch.mesh, false)[0];
        if (h) {
          const hn = this.hitNormal(h, dir);
          if (hn.dot(n0) > 0.6) avg.add(hn);
        }
      }
      avg.normalize();
    }

    // readable orientation: upright on walls and car sides, facing the player on flat tops / ground
    const flat = Math.abs(avg.y) > 0.72;
    const forwardHint = flat ? new THREE.Vector3(camDir.x, 0, camDir.z).normalize() : undefined;
    const { right, up } = this.computeSurfaceBasis(avg, 0, forwardHint);

    // largest size (and smallest shift) at which the sticker lies fully on the surface;
    // a time budget keeps dense car meshes from stalling the frame
    const deadline = performance.now() + 6;
    const scales = vehicle ? FIT_SCALES : SLIM_FIT_SCALES;
    const tries: Array<[number, number, number]> = [];
    for (const scale of scales) tries.push([scale, 0, 0]);
    for (const scale of scales) for (const [su, sv] of FIT_SHIFTS.slice(1)) tries.push([scale, su, sv]);
    // centred first at every size, then shifted: the aim point matters more than the last few cm
    let best: { scale: number; center: THREE.Vector3 } | null = null;
    for (const [scale, su, sv] of tries) {
      if (performance.now() > deadline) break;
      if (best && scale <= best.scale) continue;
      const [w, h] = stickerDimensions(sticker, size0 * scale);
      const center = hit.point.clone().addScaledVector(right, su * w).addScaledVector(up, sv * h);
      if (this.coverage(patch.mesh, center, avg, right, up, w, h, 4, true) >= 0.999) best = { scale, center };
    }
    if (best) {
      return { sticker, point: best.center, normal: avg, size: size0 * best.scale, forwardHint, patch, vehicle, label, fits: true };
    }
    const minSize = size0 * scales[scales.length - 1];
    const [w, h] = stickerDimensions(sticker, minSize);
    const fits = this.coverage(patch.mesh, hit.point, avg, right, up, w, h, 4) >= 0.8;
    return { sticker, point: hit.point.clone(), normal: avg, size: minSize, forwardHint, patch, vehicle, label, fits };
  }

  /** The preview is the real conforming sticker mesh (ghost material): what you see is what Enter sticks */
  private rebuildPreview(plan: StickerPlan): void {
    const mesh = this.buildStickerMesh(plan, this.group, true);
    if (this.previewMesh) {
      this.group.remove(this.previewMesh);
      this.previewMesh.geometry.dispose();
    }
    const mat = this.getPreviewMaterial(plan.sticker);
    mat.color.copy(plan.fits ? this.validTint : this.invalidTint);
    mesh.material = mat;
    mesh.name = 'StickerPreviewGhost';
    mesh.renderOrder = 12;
    this.previewMesh = mesh;
    this.previewStickerId = plan.sticker.id;
    this.group.add(mesh);
  }

  private buildStickerMesh(plan: StickerPlan, parent: THREE.Object3D, preview: boolean): THREE.Mesh {
    const offset = plan.vehicle ? 0.012 : plan.normal.y > 0.8 ? 0.02 : 0.03;
    return this.createConformingStickerMesh(
      plan.sticker,
      plan.point,
      plan.normal,
      plan.size,
      0,
      plan.patch ? [plan.patch.mesh] : [],
      parent,
      preview ? offset + 0.006 : offset,
      plan.forwardHint,
      plan.patch ? 6 : 1
    );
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
    if (this.candidates.length === 0) this.collectCandidates(characterPos, vehicles);
    const plan =
      this.plan && this.plan.sticker.id === sticker.id
        ? this.plan
        : this.analyse(sticker, camera, characterPos, characterYaw, vehicles);
    if (!plan.fits) return null;

    const parent = plan.vehicle ? this.getOrCreateVehicleStickerGroup(plan.vehicle) : this.group;
    const mesh = this.buildStickerMesh(plan, parent, false);
    parent.add(mesh);

    // Center the geometry around its local pivot so the pop-in spring scales cleanly in place!
    mesh.geometry.computeBoundingBox();
    if (mesh.geometry.boundingBox) {
      const center = new THREE.Vector3();
      mesh.geometry.boundingBox.getCenter(center);
      mesh.geometry.translate(-center.x, -center.y, -center.z);
      mesh.position.copy(center);
    }

    this.placedMeshes.push(mesh);
    this.popAnimations.push({ mesh, age: 0, duration: 0.24, baseScale: mesh.scale.clone() });

    return { sticker, targetLabel: plan.label, onVehicle: plan.vehicle !== null };
  }

  /** debug: run the live analysis for a virtual camera at `from` looking at `to`, show the preview */
  public debugAimAt(
    from: THREE.Vector3,
    to: THREE.Vector3,
    selectedIndex: number,
    characterPos: THREE.Vector3,
    vehicles: VehicleController[]
  ): Record<string, unknown> | null {
    const sticker = STICKER_CATALOG[selectedIndex] ?? STICKER_CATALOG[0];
    const cam = new THREE.PerspectiveCamera();
    cam.position.copy(from);
    cam.lookAt(to);
    cam.updateMatrixWorld(true);
    const t0 = performance.now();
    this.collectCandidates(characterPos, vehicles);
    const t1 = performance.now();
    const plan = this.analyse(sticker, cam, characterPos, 0, vehicles);
    const t2 = performance.now();
    const again = this.analyse(sticker, cam, characterPos, 0, vehicles);
    const t3 = performance.now();
    void again;
    this.debugTimes = { collectMs: +(t1 - t0).toFixed(1), analyseMs: +(t2 - t1).toFixed(1), analyseCachedMs: +(t3 - t2).toFixed(1) };
    this.plan = plan;
    this.analyseTimer = 30; // keep this preview until the next debug aim
    this.rebuildPreview(plan);
    if (this.previewMesh) this.previewMesh.visible = plan.patch !== null;
    return this.getDebugPlan();
  }

  /** debug: first objects along a camera ray over the WHOLE scene, and why each one is or is not a candidate */
  public debugWhyNot(camera: THREE.Camera): unknown[] {
    const dir = camera.getWorldDirection(new THREE.Vector3());
    this.raycaster.set(camera.position, dir);
    this.raycaster.near = 0.05;
    this.raycaster.far = 40;
    const cand = new Set(this.candidates);
    this.raycaster.camera = camera; // sprites need it
    return this.raycaster.intersectObject(this.scene, true).slice(0, 6).map((h) => {
      const o = h.object as THREE.Mesh;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const geo = o.geometry as THREE.BufferGeometry | undefined;
      const chain: string[] = [];
      for (let p: THREE.Object3D | null = o; p; p = p.parent) chain.push(p.name || p.type);
      return {
        dist: +h.distance.toFixed(2),
        type: o.type,
        chain: chain.slice(0, 5).join(' < '),
        candidate: cand.has(o),
        visible: o.visible,
        transparent: mats.map((m) => m && `${m.transparent}/${m.opacity}/${m.side}/${m.visible}`).join(','),
        radius: geo?.boundingSphere ? +geo.boundingSphere.radius.toFixed(1) : null,
        sticker: !!o.userData.isSticker,
      };
    });
  }

  /** debug: what the live analysis currently sees */
  public getDebugPlan(): Record<string, unknown> | null {
    const p = this.plan;
    if (!p) return null;
    const probe = (scale: number) => {
      if (!p.patch) return null;
      const { right, up } = this.computeSurfaceBasis(p.normal, 0, p.forwardHint);
      const [w, h] = stickerDimensions(p.sticker, p.size * scale);
      return this.coverage(p.patch.mesh, p.point, p.normal, right, up, w, h, 4);
    };
    return {
      label: p.label,
      fits: p.fits,
      size: p.size,
      point: p.point.toArray().map((v) => +v.toFixed(2)),
      normal: p.normal.toArray().map((v) => +v.toFixed(2)),
      patchTris: p.patch ? p.patch.mesh.geometry.getAttribute('position').count / 3 : 0,
      coverageNow: probe(1),
      candidates: this.candidates.length,
      ...this.debugTimes,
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
