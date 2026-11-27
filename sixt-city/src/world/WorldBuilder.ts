import * as THREE from 'three';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { ProceduralTextures } from '../engine/ProceduralTextures';
import { BeachAndOcean } from './BeachAndOcean';
import { Buildings } from './Buildings';
import { RoadNetwork } from './RoadNetwork';
import { SixtStation } from './SixtStation';
import { VegetationAndProps } from './VegetationAndProps';

export class WorldBuilder {
  public readonly root = new THREE.Group();
  private readonly roads: RoadNetwork;
  private readonly beachAndOcean: BeachAndOcean;
  private readonly buildings: Buildings;
  private readonly sixtStation: SixtStation;
  private readonly vegetation: VegetationAndProps;

  constructor(scene: THREE.Scene, physics: PhysicsWorld, textures: ProceduralTextures) {
    this.root.name = 'SixtCityWorld';

    this.roads = new RoadNetwork(physics, textures);
    this.beachAndOcean = new BeachAndOcean(physics, textures);
    this.buildings = new Buildings(physics, textures);
    this.sixtStation = new SixtStation(physics, textures);
    this.vegetation = new VegetationAndProps(physics);

    this.root.add(
      this.roads.group,
      this.beachAndOcean.group,
      this.buildings.group,
      this.sixtStation.group,
      this.vegetation.group
    );
    scene.add(this.root);
  }

  public update(elapsedTime: number): void {
    this.beachAndOcean.update(elapsedTime);
    this.sixtStation.update(elapsedTime);
    this.vegetation.update(elapsedTime);
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          m.dispose();
        }
      }
    });
  }
}
