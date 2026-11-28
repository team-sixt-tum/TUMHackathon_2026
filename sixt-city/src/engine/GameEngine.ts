import * as THREE from 'three';
import { GameAudio } from '../audio/GameAudio';
import { CameraController } from '../camera/CameraController';
import { CharacterController } from '../character/CharacterController';
import { RADIO_TRACKS } from '../config/radioConfig';
import { COASTAL_ZONES, getLocationName, isOnRoadSurface } from '../config/worldLayout';
import { ControlMode, GraphicsQuality, HudSnapshot, HudToast } from '../types/game';
import { TireEffects } from '../vehicles/TireEffects';
import { VehicleController } from '../vehicles/VehicleController';
import { VehicleManager } from '../vehicles/VehicleManager';
import { WorldBuilder } from '../world/WorldBuilder';
import { InputManager } from './InputManager';
import { PhysicsWorld } from './PhysicsWorld';
import { ProceduralTextures } from './ProceduralTextures';
import { RendererManager } from './RendererManager';

/** Keys the radio wheel takes over from steering while it is open */
const RADIO_WHEEL_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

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
  private readonly audio = new GameAudio();
  private tireEffects!: TireEffects;

  // Notifications & roadside rescue
  private toast: (HudToast & { expiresAt: number }) | null = null;
  private toastSeq = 0;
  private fade = false;
  private safeSpot: { x: number; y: number; z: number; yaw: number } | null = null;
  private safeTimer = 0;
  private rescueTimer = 0;
  private flipTimer = 0;
  private lastImpact = 0;

  private mode: ControlMode = 'character';
  private radioWheelOpen = false;
  private radioWheelSelected = 0;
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
    await this.vehicleManager.spawnFleet(() => this.publishHudSnapshot(true));

    if (this.disposed) return;

    this.character = new CharacterController(this.rendererManager.scene, this.physics);
    this.cameraController = new CameraController(this.rendererManager.camera, this.physics);
    this.tireEffects = new TireEffects();
    this.rendererManager.scene.add(this.tireEffects.group);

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
      getSkidSegmentCount: () => this.tireEffects.getSkidSegmentCount(),
      getLastSkidSample: () => this.tireEffects.getLastSkidSample(),
      getLastImpact: () => this.lastImpact,
      enterVehicleById: (id: string) => this.debugEnterVehicleById(id),
      getWheelPivotRotationX: () => {
        const v = this.vehicleManager.getActiveVehicle();
        return v ? v.visuals.wheelNodes.map((n) => +n.rotation.x.toFixed(3)) : null;
      },
      teleportVehicle: (x: number, y: number, z: number, yaw = 0) =>
        this.vehicleManager.getActiveVehicle()?.teleportTo(x, y, z, yaw),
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
      this.updateDrivingFeedback(frameDt);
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
    if (this.input.consumePress('KeyM')) {
      this.audio.setMuted(!this.audio.isMuted());
      this.showToast('Sound', this.audio.isMuted() ? 'Muted (M)' : 'On (M)', 1.4);
    }
    // R: in the car it opens / closes the radio wheel, on foot it turns the radio on / off
    if (this.input.consumePress('KeyR')) {
      if (!this.audio.hasRadio()) {
        this.showToast('Radio', 'No music files (public/audio/)', 2);
      } else if (this.mode === 'vehicle') {
        this.setRadioWheelOpen(!this.radioWheelOpen);
      } else {
        const track = this.audio.toggleRadio();
        this.showToast('Radio', track ? `♪ ${track.title} — ${track.artist}` : 'Off (R)', 2.2);
      }
      this.publishHudSnapshot(true);
    }
    if (this.radioWheelOpen) {
      this.handleRadioWheelInput();
    }
    // N: next song in the fixed playlist order
    if (this.input.consumePress('KeyN')) {
      if (!this.audio.hasRadio()) {
        this.showToast('Radio', 'No music files (public/audio/)', 2);
      } else {
        const track = this.audio.nextTrack();
        this.radioWheelSelected = this.audio.getTrackIndex();
        if (track && !this.radioWheelOpen) {
          this.showToast('Radio', `⏭ ${track.title} — ${track.artist}`, 2.2);
        }
      }
      this.publishHudSnapshot(true);
    }
    if (this.input.consumePress('F3')) {
      this.debugMode = !this.debugMode;
      this.publishHudSnapshot(true);
    }
  }

  /**
   * Radio wheel (in the car): arrow keys step around the circle and tune in live,
   * one slot per song in RADIO_TRACKS. R, Enter or Esc close it.
   */
  private setRadioWheelOpen(open: boolean): void {
    if (open === this.radioWheelOpen) return;
    this.radioWheelOpen = open;
    // the arrows steer the car otherwise; W/S/A/D keep driving while the wheel is open
    this.input.setSuppressedKeys(open ? RADIO_WHEEL_KEYS : []);
    if (open) {
      this.radioWheelSelected = this.audio.getTrackIndex();
    } else if (this.audio.isRadioOn()) {
      const track = RADIO_TRACKS[this.audio.getTrackIndex()];
      if (track) this.showToast('Radio', `♪ ${track.title} — ${track.artist}`, 2.2);
    }
    this.publishHudSnapshot(true);
  }

  private handleRadioWheelInput(): void {
    const count = RADIO_TRACKS.length;
    let step = 0;
    if (this.input.consumePress('ArrowRight') || this.input.consumePress('ArrowDown')) step += 1;
    if (this.input.consumePress('ArrowLeft') || this.input.consumePress('ArrowUp')) step -= 1;
    if (step !== 0 && count > 0) {
      this.radioWheelSelected = (((this.radioWheelSelected + step) % count) + count) % count;
      this.audio.selectTrack(this.radioWheelSelected);
      this.publishHudSnapshot(true);
    }
    if (this.input.consumePress('Enter') || this.input.consumePress('Escape')) {
      this.setRadioWheelOpen(false);
    }
  }

  public tryToggleVehicle(): boolean {
    if (this.mode === 'character') {
      const charPos = this.character.getPosition(this.tempPlayerPos);
      const nearest = this.vehicleManager.findNearestInteractable(charPos);
      if (nearest) {
        this.enterVehicle(nearest.controller);
        return true;
      }
      return false;
    } else {
      this.setRadioWheelOpen(false);
      const exitPos = this.vehicleManager.exitActiveVehicle();
      this.audio.thud(2.2);
      this.rescueTimer = 0;
      this.fade = false;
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

  private enterVehicle(vehicle: VehicleController): void {
    this.character.setActive(false);
    this.vehicleManager.enterVehicle(vehicle);
    this.audio.thud(2.2);
    this.rememberSafeSpot(vehicle, true);
    this.flipTimer = 0;
    this.mode = 'vehicle';
    this.cameraController.onModeChanged('vehicle', vehicle);
    this.publishHudSnapshot(true);
  }

  /** Debug/tests: jump straight into a specific fleet car */
  private debugEnterVehicleById(id: string): boolean {
    const vehicle = this.vehicleManager.vehicles.find((v) => v.config.id === id);
    if (!vehicle) return false;
    if (this.mode === 'vehicle') this.tryToggleVehicle();
    this.enterVehicle(vehicle);
    return true;
  }

  public setPausedForMenu(paused: boolean): void {
    if (paused) this.setRadioWheelOpen(false);
    this.pausedForMenu = paused;
    this.input?.setUiBlocked(paused);
    this.audio.setSuspended(paused);
    this.publishHudSnapshot(true);
  }

  /** Call from a user gesture: browsers only allow audio after interaction */
  public startAudio(): void {
    this.audio.start();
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

  /** Sound, tyre effects, collision feedback and roadside rescue (per frame) */
  private updateDrivingFeedback(dt: number): void {
    const vehicle = this.mode === 'vehicle' ? this.vehicleManager.getActiveVehicle() : null;

    if (vehicle) {
      const impact = vehicle.consumeImpact();
      if (impact > 1.2) {
        this.lastImpact = impact;
        this.audio.thud(impact);
        this.cameraController.addShake(impact);
      }
      this.updateRoadsideRescue(dt, vehicle);
    }

    this.tireEffects.update(dt, vehicle);
    this.audio.update({
      active: vehicle !== null,
      inside: this.cameraController.getPerspective() !== 'chase',
      electric: vehicle?.isElectric ?? false,
      cylinders: vehicle?.cylinders ?? 8,
      rpm: vehicle?.getRpm() ?? 0,
      throttle: vehicle?.getThrottle() ?? 0,
      speed: vehicle?.getSpeedMs() ?? 0,
      slip: vehicle?.getTireSlip() ?? 0,
    });
  }

  private updateRoadsideRescue(dt: number, vehicle: VehicleController): void {
    const pos = vehicle.getPosition(this.tempPlayerPos);

    if (this.rescueTimer > 0) {
      this.rescueTimer -= dt;
      if (this.rescueTimer <= 0) {
        const s = this.safeSpot;
        if (s) vehicle.teleportTo(s.x, s.y, s.z, s.yaw);
        else vehicle.resetUpright();
        this.fade = false;
        this.flipTimer = 0;
        this.publishHudSnapshot(true);
      }
      return;
    }

    // Drove into the surf (the pier deck is higher up) or fell out of the world
    const inOcean = pos.x > COASTAL_ZONES.shorelineX && pos.y < 0.6;
    if (inOcean || pos.y < -3) {
      this.rescueTimer = 0.9;
      this.fade = true;
      this.showToast('Splash!', 'The ocean is not a parking spot — towing you back.', 3);
      this.publishHudSnapshot(true);
      return;
    }

    // Stuck on the roof or side
    if (vehicle.getUpY() < 0.3 && vehicle.getSpeedMs() < 4) {
      this.flipTimer += dt;
      if (this.flipTimer > 2) {
        this.flipTimer = 0;
        vehicle.resetUpright();
        this.showToast('SIXT Assistance', 'Back on four wheels. Drive safe!', 2.5);
      }
    } else {
      this.flipTimer = 0;
    }

    this.safeTimer += dt;
    if (this.safeTimer > 0.5) {
      this.safeTimer = 0;
      this.rememberSafeSpot(vehicle, false);
    }
  }

  private rememberSafeSpot(vehicle: VehicleController, force: boolean): void {
    const pos = vehicle.getPosition(new THREE.Vector3());
    const ok =
      force ||
      (isOnRoadSurface(pos.x, pos.z) &&
        vehicle.getUpY() > 0.9 &&
        vehicle.countGroundedWheels() >= 3 &&
        vehicle.getSpeedMs() < 30);
    if (ok) this.safeSpot = { x: pos.x, y: Math.max(pos.y, 0.4) + 0.6, z: pos.z, yaw: vehicle.getYaw() };
  }

  private showToast(title: string, text: string, seconds = 3): void {
    this.toast = { id: ++this.toastSeq, title, text, expiresAt: this.elapsedTime + seconds };
    this.publishHudSnapshot(true);
  }

  private buildHudSnapshot(): HudSnapshot {
    const activeVehicle = this.vehicleManager.getActiveVehicle();
    let px = 0;
    let pz = 0;
    let pyaw = 0;
    let speedKmh = 0;
    let gearLabel = 'P';
    let rpmRatio = 0;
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
      rpmRatio = t.rpmRatio;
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
      rpmRatio,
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
      fleetLoadedCount: this.vehicleManager.getLoadedFleetCount(),
      fleetTotalCount: this.vehicleManager.getTotalFleetCount(),
      fps: this.currentFps,
      pointerLocked: this.input.isPointerLocked(),
      quality: this.rendererManager.getQuality(),
      debugMode: this.debugMode,
      toast:
        this.toast && this.toast.expiresAt > this.elapsedTime
          ? { id: this.toast.id, title: this.toast.title, text: this.toast.text }
          : null,
      fade: this.fade,
      audioMuted: this.audio.isMuted(),
      radioOn: this.audio.isRadioOn(),
      radioTrackIndex: this.audio.getTrackIndex(),
      radioWheelOpen: this.radioWheelOpen,
      radioWheelSelected: this.radioWheelSelected,
    };
  }

  private publishHudSnapshot(_force: boolean): void {
    if (!this.ready) return;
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
    this.audio.dispose();
    this.tireEffects?.dispose();
    this.character?.dispose();
    this.vehicleManager?.dispose();
    this.worldBuilder?.dispose();
    this.textures?.dispose();
    this.physics?.dispose();
    this.rendererManager?.dispose();
  }
}
