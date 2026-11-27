import * as THREE from 'three';
import { CameraController } from '../camera/CameraController';
import { CharacterController } from '../character/CharacterController';
import { getLocationName } from '../config/worldLayout';
import { ControlMode, GraphicsQuality, HudSnapshot } from '../types/game';
import { VehicleManager } from '../vehicles/VehicleManager';
import { WorldBuilder } from '../world/WorldBuilder';
import { InputManager } from './InputManager';
import { PhysicsWorld } from './PhysicsWorld';
import { ProceduralTextures } from './ProceduralTextures';
import { RendererManager } from './RendererManager';

export type HudListener = (snapshot: HudSnapshot) => void;

/**
 * Core SIXT City game engine orchestrator.
 * Owns Three.js renderer, Rapier physics world, procedural Miami city,
 * fleet vehicles, player character, camera, and input loop completely outside React
 * so UI updates never trigger 3D scene reconstruction.
 */
export class GameEngine {
  private readonly container: HTMLElement;
  private readonly onHudUpdate: HudListener;

  private rendererManager!: RendererManager;
  private physics!: PhysicsWorld;
  private textures!: ProceduralTextures;
  private worldBuilder!: WorldBuilder;
  private vehicleManager!: VehicleManager;
  private character!: CharacterController;
  private cameraController!: CameraController;
  private input!: InputManager;

  private mode: ControlMode = 'character';
  private debugMode = false;
  private pausedForMenu = false;
  private ready = false;
  private disposed = false;

  private rafId: number | null = null;
  private lastFrameTime = 0;
  private elapsedTime = 0;
  private accumulator = 0;
  private lastHudPublishTime = 0;

  // Rolling FPS tracker
  private fpsFrames = 0;
  private fpsWindowStart = 0;
  private currentFps = 60;

  private readonly tempPlayerPos = new THREE.Vector3();
  private readonly onResizeBound: () => void;

  constructor(container: HTMLElement, onHudUpdate: HudListener) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.onResizeBound = () => this.rendererManager?.resize();
  }

  public async init(initialQuality: GraphicsQuality = 'high'): Promise<void> {
    this.rendererManager = new RendererManager(this.container, initialQuality);
    this.textures = new ProceduralTextures();
    this.physics = new PhysicsWorld();
    await this.physics.init();

    if (this.disposed) return;

    this.input = new InputManager(this.rendererManager.renderer.domElement);
    this.worldBuilder = new WorldBuilder(this.rendererManager.scene, this.physics, this.textures);
    this.vehicleManager = new VehicleManager(this.rendererManager.scene, this.physics);
    await this.vehicleManager.spawnFleet();

    if (this.disposed) return;

    this.character = new CharacterController(this.rendererManager.scene, this.physics);
    this.cameraController = new CameraController(this.rendererManager.camera, this.physics);

    window.addEventListener('resize', this.onResizeBound);

    // Warm up a few physics steps so cars settle smoothly on their suspension immediately
    for (let i = 0; i < 20; i++) {
      this.vehicleManager.capturePreStep();
      this.vehicleManager.stepPhysics(this.physics.fixedTimestep, this.input);
      this.physics.step();
      this.vehicleManager.capturePostStep();
    }
    this.vehicleManager.updateVisuals(1);

    this.ready = true;
    this.lastFrameTime = performance.now();
    this.fpsWindowStart = this.lastFrameTime;
    this.publishHudSnapshot(true);

    // Expose a clean read-only debug handle on window for testing & diagnostics
    (window as unknown as Record<string, unknown>).__SIXT_CITY__ = {
      getSnapshot: () => this.buildHudSnapshot(),
      enterNearestVehicle: () => this.tryToggleVehicle(),
      teleportToOceanDrive: () => this.debugTeleportOceanDrive(),
    };

    this.rafId = requestAnimationFrame(this.loop);
  }

  private readonly loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const frameDt = Math.min(0.05, Math.max(0.0001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.elapsedTime += frameDt;

    // FPS tracking
    this.fpsFrames++;
    if (now - this.fpsWindowStart >= 500) {
      this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.fpsWindowStart));
      this.fpsFrames = 0;
      this.fpsWindowStart = now;
    }

    if (!this.pausedForMenu) {
      this.handleGlobalInputs();

      // Fixed-timestep physics accumulator (60 Hz)
      this.accumulator += frameDt;
      const fixedDt = this.physics.fixedTimestep;
      let steps = 0;
      while (this.accumulator >= fixedDt && steps < 4) {
        this.physics.capturePreStepTransforms();
        this.vehicleManager.capturePreStep();
        this.character.capturePreStep();

        if (this.mode === 'character') {
          this.character.stepPhysics(fixedDt, this.input, this.cameraController.getYaw());
        }
        this.vehicleManager.stepPhysics(fixedDt, this.input);
        this.physics.step();

        this.vehicleManager.capturePostStep();
        this.character.capturePostStep();

        this.accumulator -= fixedDt;
        steps++;
      }

      const alpha = this.accumulator / fixedDt;
      this.physics.interpolateDynamicProps(alpha);
      this.vehicleManager.updateVisuals(alpha);
      this.character.updateVisuals(alpha, frameDt);

      const charPos = this.character.getPosition(this.tempPlayerPos);
      this.cameraController.update(
        frameDt,
        this.mode,
        this.input,
        charPos,
        this.vehicleManager.getActiveVehicle()
      );
      this.input.endFrame();
    }

    // Animate ocean waves, palm breeze, SIXT glow, and render frame
    this.worldBuilder.update(this.elapsedTime);
    this.rendererManager.render(this.elapsedTime);

    // Throttled HUD update (~18 Hz) so React stays lightweight
    if (now - this.lastHudPublishTime >= 55) {
      this.lastHudPublishTime = now;
      this.publishHudSnapshot(false);
    }
  };

  private handleGlobalInputs(): void {
    if (this.input.consumePress('KeyE')) {
      this.tryToggleVehicle();
    }
    if (this.input.consumePress('KeyC') && this.mode === 'vehicle') {
      this.cameraController.togglePerspective();
      this.publishHudSnapshot(true);
    }
    if (this.input.consumePress('F3')) {
      this.debugMode = !this.debugMode;
      this.publishHudSnapshot(true);
    }
  }

  public tryToggleVehicle(): boolean {
    if (this.mode === 'character') {
      const charPos = this.character.getPosition(this.tempPlayerPos);
      const nearest = this.vehicleManager.findNearestInteractable(charPos);
      if (nearest) {
        this.character.setActive(false);
        this.vehicleManager.enterVehicle(nearest.controller);
        this.mode = 'vehicle';
        this.cameraController.onModeChanged('vehicle', nearest.controller);
        this.publishHudSnapshot(true);
        return true;
      }
      return false;
    } else {
      const exitPos = this.vehicleManager.exitActiveVehicle();
      this.mode = 'character';
      if (exitPos) {
        this.character.setActive(true, exitPos);
      } else {
        this.character.setActive(true);
      }
      this.cameraController.onModeChanged('character', null);
      this.publishHudSnapshot(true);
      return true;
    }
  }

  public setPausedForMenu(paused: boolean): void {
    this.pausedForMenu = paused;
    this.input?.setUiBlocked(paused);
    this.publishHudSnapshot(true);
  }

  public requestPointerLock(): void {
    if (!this.pausedForMenu) {
      this.input?.requestPointerLock();
    }
  }

  public setQuality(quality: GraphicsQuality): void {
    this.rendererManager?.setQuality(quality);
    this.publishHudSnapshot(true);
  }

  public toggleDebugMode(): void {
    this.debugMode = !this.debugMode;
    this.publishHudSnapshot(true);
  }

  public toggleCameraPerspective(): void {
    if (this.mode === 'vehicle') {
      this.cameraController.togglePerspective();
      this.publishHudSnapshot(true);
    }
  }

  public resetActiveVehicle(): void {
    this.vehicleManager.getActiveVehicle()?.resetUpright();
  }

  private debugTeleportOceanDrive(): void {
    const active = this.vehicleManager.getActiveVehicle();
    if (active) {
      active.chassisBody.setTranslation({ x: 40, y: 1.0, z: -20 }, true);
      active.chassisBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      active.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      active.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  private buildHudSnapshot(): HudSnapshot {
    const activeVehicle = this.vehicleManager.getActiveVehicle();
    let px = 0;
    let pz = 0;
    let pyaw = 0;
    let speedKmh = 0;
    let gearLabel = 'P';
    let isDrifting = false;
    let isHandbraking = false;
    let nearbyVehicle = null;

    if (this.mode === 'vehicle' && activeVehicle) {
      activeVehicle.getPosition(this.tempPlayerPos);
      px = this.tempPlayerPos.x;
      pz = this.tempPlayerPos.z;
      pyaw = activeVehicle.getYaw();
      const t = activeVehicle.getTelemetry();
      speedKmh = t.speedKmh;
      gearLabel = t.gearLabel;
      isDrifting = t.isDrifting;
      isHandbraking = t.isHandbraking;
    } else {
      this.character.getPosition(this.tempPlayerPos);
      px = this.tempPlayerPos.x;
      pz = this.tempPlayerPos.z;
      pyaw = this.character.getYaw();
      const nearest = this.vehicleManager.findNearestInteractable(this.tempPlayerPos);
      nearbyVehicle = nearest ? nearest.info : null;
    }

    return {
      ready: this.ready,
      mode: this.mode,
      cameraPerspective: this.cameraController.getPerspective(),
      speedKmh,
      gearLabel,
      isDrifting,
      isHandbraking,
      isSprinting: this.mode === 'character' && this.character.getIsSprinting(),
      playerX: px,
      playerZ: pz,
      playerYaw: pyaw,
      cameraYaw: this.cameraController.getYaw(),
      currentStreet: getLocationName(px, pz),
      activeVehicle: activeVehicle ? activeVehicle.config : null,
      nearbyVehicle,
      vehicles: this.vehicleManager.getMinimapMarkers(),
      fps: this.currentFps,
      pointerLocked: this.input.isPointerLocked(),
      quality: this.rendererManager.getQuality(),
      debugMode: this.debugMode,
    };
  }

  private publishHudSnapshot(force: boolean): void {
    if (!this.ready && !force) return;
    this.onHudUpdate(this.buildHudSnapshot());
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResizeBound);
    this.input?.dispose();
    this.character?.dispose();
    this.vehicleManager?.dispose();
    this.worldBuilder?.dispose();
    this.textures?.dispose();
    this.physics?.dispose();
    this.rendererManager?.dispose();
  }
}
