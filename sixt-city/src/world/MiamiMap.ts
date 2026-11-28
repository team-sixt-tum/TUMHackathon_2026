import * as THREE from 'three';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import {
  CITY_BLOCKS,
  COASTAL_ZONES,
  getLocationName,
  isOnRoadSurface,
  ROAD_SEGMENTS,
  SIXT_LAYOUT,
  WORLD_BOUNDS,
} from '../config/worldLayout';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { ProceduralTextures } from '../engine/ProceduralTextures';
import { GameMap, MinimapSource, SpawnPose } from './GameMap';
import { WorldBuilder } from './WorldBuilder';

/** The original hand-built Miami Beach block (procedural city, beach, SIXT flagship lot). */
export class MiamiMap implements GameMap {
  public readonly id = 'miami' as const;
  public readonly group: THREE.Object3D;
  public readonly playerSpawn: SpawnPose = {
    x: SIXT_LAYOUT.playerSpawn.x,
    z: SIXT_LAYOUT.playerSpawn.z,
    yaw: SIXT_LAYOUT.playerSpawn.yaw,
  };
  public readonly vehicleSpawns: SpawnPose[] = VEHICLE_REGISTRY.map((c) => ({
    x: c.spawnPosition[0],
    z: c.spawnPosition[2],
    yaw: c.spawnYaw,
  }));
  public readonly minimap: MinimapSource;
  public readonly followShadows = false;
  public readonly atmosphere = 'sunset' as const;

  private readonly world: WorldBuilder;

  constructor(scene: THREE.Scene, physics: PhysicsWorld, textures: ProceduralTextures) {
    this.world = new WorldBuilder(scene, physics, textures);
    this.group = this.world.root;
    this.minimap = buildMiamiMinimap();
  }

  public getLocationName(x: number, z: number): string {
    return getLocationName(x, z);
  }

  public isOnRoadSurface(x: number, z: number): boolean {
    return isOnRoadSurface(x, z);
  }

  public isInWater(x: number, y: number): boolean {
    // the pier deck is higher up
    return x > COASTAL_ZONES.shorelineX && y < 0.6;
  }

  public landmarkNear(): string | null {
    return null;
  }

  public getDriveOffRoute(): Array<{ x: number; z: number }> {
    // Ocean Drive southbound/northbound clear palm-lined cruise lane
    return [
      { x: 40, z: 38 },
      { x: 40, z: -135 },
    ];
  }

  public update(elapsedTime: number): void {
    this.world.update(elapsedTime);
  }

  public dispose(): void {
    this.world.dispose();
  }
}

function buildMiamiMinimap(): MinimapSource {
  const minX = WORLD_BOUNDS.minX - 4;
  const maxX = WORLD_BOUNDS.maxX + 18;
  const minZ = WORLD_BOUNDS.minZ - 4;
  const maxZ = WORLD_BOUNDS.maxZ + 4;
  const ppm = 4;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((maxX - minX) * ppm);
  canvas.height = Math.ceil((maxZ - minZ) * ppm);
  const ctx = canvas.getContext('2d')!;
  const wx = (x: number) => (x - minX) * ppm;
  const wz = (z: number) => (z - minZ) * ppm;
  const W = canvas.width;
  const H = canvas.height;

  ctx.fillStyle = '#181b22';
  ctx.fillRect(0, 0, W, H);

  const beachX = wx(COASTAL_ZONES.beachMinX);
  const oceanX = wx(COASTAL_ZONES.shorelineX);
  ctx.fillStyle = '#c4a77d';
  ctx.fillRect(beachX, 0, oceanX - beachX, H);
  const oceanGrad = ctx.createLinearGradient(oceanX, 0, W, 0);
  oceanGrad.addColorStop(0, '#1ab7bf');
  oceanGrad.addColorStop(1, '#0b5d7a');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(oceanX, 0, W - oceanX, H);
  const promX = wx(COASTAL_ZONES.promenadeMinX);
  ctx.fillStyle = '#5a5047';
  ctx.fillRect(promX, 0, beachX - promX, H);

  const block = (b: { minX: number; maxX: number; minZ: number; maxZ: number }, fill: string, stroke?: string) => {
    ctx.fillStyle = fill;
    ctx.fillRect(wx(b.minX), wz(b.minZ), (b.maxX - b.minX) * ppm, (b.maxZ - b.minZ) * ppm);
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.2 * ppm * 0.6;
      ctx.strokeRect(wx(b.minX), wz(b.minZ), (b.maxX - b.minX) * ppm, (b.maxZ - b.minZ) * ppm);
    }
  };
  block(CITY_BLOCKS.northWest, '#262b36');
  block(CITY_BLOCKS.southWest, '#262b36');
  block(CITY_BLOCKS.southEast, '#2b303d');
  block(CITY_BLOCKS.sixtStation, '#231c18', 'rgba(255, 95, 0, 0.7)');
  block(SIXT_LAYOUT.building, '#ff5f00');

  ctx.fillStyle = '#3b414f';
  for (const seg of ROAD_SEGMENTS) {
    if (seg.axis === 'z') {
      ctx.fillRect(wx(seg.center - seg.width / 2), wz(seg.min), seg.width * ppm, (seg.max - seg.min) * ppm);
    } else {
      ctx.fillRect(wx(seg.min), wz(seg.center - seg.width / 2), (seg.max - seg.min) * ppm, seg.width * ppm);
    }
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = ppm * 0.5;
  for (const seg of ROAD_SEGMENTS) {
    ctx.beginPath();
    if (seg.axis === 'z') {
      ctx.moveTo(wx(seg.center), wz(seg.min));
      ctx.lineTo(wx(seg.center), wz(seg.max));
    } else {
      ctx.moveTo(wx(seg.min), wz(seg.center));
      ctx.lineTo(wx(seg.max), wz(seg.center));
    }
    ctx.stroke();
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${10 * ppm}px Inter, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(
    'SIXT',
    wx((SIXT_LAYOUT.building.minX + SIXT_LAYOUT.building.maxX) * 0.5),
    wz((SIXT_LAYOUT.building.minZ + SIXT_LAYOUT.building.maxZ) * 0.5) + 3 * ppm
  );

  return {
    canvas,
    minX,
    minZ,
    pxPerMeter: ppm,
    followPlayer: false,
    viewMeters: Math.max(maxX - minX, maxZ - minZ),
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    backgroundColor: '#181b22',
  };
}
