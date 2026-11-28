import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { createSunFlare, GTA_LIGHTING, GTA_SKY_FRAGMENT_SHADER, GTA_SUN_DIRECTION, GtaGradeShader } from './gtaLook';
import { GRAPHICS_PRESETS } from '../config/graphicsPresets';
import { GraphicsQuality } from '../types/game';

/** Low dramatic golden-hour Miami sunset sun direction casting long cinematic palm shadows */
export const SUN_DIRECTION = new THREE.Vector3(-0.78, 0.17, 0.34).normalize();

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDirection;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldDirection = normalize(worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uTime;
  varying vec3 vWorldDirection;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p = p * 2.02 + vec2(13.2, 7.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDirection);
    vec3 sunD = normalize(uSunDir);
    float h = max(dir.y, 0.0);

    // Iconic GTA Vice City / Miami Beach golden-magenta sunset palette
    vec3 horizonApricot = vec3(1.00, 0.52, 0.28);
    vec3 flamingoPink   = vec3(0.96, 0.36, 0.52);
    vec3 twilightViolet = vec3(0.42, 0.22, 0.56);
    vec3 deepIndigo     = vec3(0.09, 0.11, 0.28);

    // Directional tint: molten gold-orange toward sun, dreamy flamingo-pink/violet Belt of Venus over the ocean!
    float sunAzimuth = dot(normalize(dir.xz + vec2(0.0001)), normalize(sunD.xz));
    float warmSide = smoothstep(-0.6, 0.85, sunAzimuth);

    vec3 horizonCol = mix(vec3(0.95, 0.44, 0.52), horizonApricot, warmSide);
    vec3 midCol     = mix(vec3(0.68, 0.30, 0.58), flamingoPink, warmSide);

    vec3 col = mix(horizonCol, midCol, smoothstep(0.0, 0.17, h));
    col = mix(col, twilightViolet, smoothstep(0.15, 0.44, h));
    col = mix(col, deepIndigo, smoothstep(0.40, 0.90, h));

    // Dramatic warm horizon band glow
    float horizonBand = exp(-h * 9.5);
    col += mix(vec3(0.32, 0.12, 0.22), vec3(0.55, 0.24, 0.08), warmSide) * horizonBand * 0.72;

    // Blazing solar Mie scattering halo + crisp glowing golden sun disc
    float sunDot = max(dot(dir, sunD), 0.0);
    col += vec3(1.0, 0.54, 0.22) * pow(sunDot, 3.5) * 0.58;
    col += vec3(1.0, 0.78, 0.46) * pow(sunDot, 22.0) * 0.75;
    col += vec3(1.3, 1.05, 0.72) * pow(sunDot, 160.0) * 0.9;

    float sunDisc = smoothstep(0.9978, 0.9992, sunDot);
    col = mix(col, vec3(1.85, 1.45, 1.02), sunDisc);

    // Layered painted Miami sunset clouds catching golden-orange undersides & purple tops
    if (dir.y > 0.015) {
      vec2 cloudUv = dir.xz / (dir.y + 0.16) * 0.95 + vec2(uTime * 0.0045, -uTime * 0.0022);
      float c1 = fbm(cloudUv * 2.1);
      float c2 = fbm(cloudUv * 4.4 - vec2(uTime * 0.003, 0.0));
      float cloudDensity = c1 * 0.72 + c2 * 0.28;
      float cloudMask = smoothstep(0.48, 0.76, cloudDensity)
                      * smoothstep(0.015, 0.16, dir.y)
                      * smoothstep(0.86, 0.22, dir.y);

      vec3 cloudShadow = vec3(0.34, 0.20, 0.44);
      vec3 cloudPink   = vec3(0.98, 0.50, 0.56);
      vec3 cloudGold   = vec3(1.25, 0.80, 0.46);
      vec3 cloudLit    = mix(cloudPink, cloudGold, pow(sunDot, 1.4) * 0.85 + warmSide * 0.25);
      float rim = smoothstep(0.45, 0.78, c2);
      vec3 cloudCol = mix(cloudShadow, cloudLit, 0.35 + 0.65 * rim);
      col = mix(col, cloudCol, cloudMask * 0.66);
    }

    // Subtle twilight stars high near the zenith
    if (dir.y > 0.45) {
      vec2 starGrid = floor(dir.xz / (dir.y + 0.01) * 140.0);
      float starVal = hash(starGrid);
      if (starVal > 0.9965) {
        float twinkle = 0.6 + 0.4 * sin(uTime * 2.4 + starVal * 100.0);
        col += vec3(0.9, 0.92, 1.0) * smoothstep(0.45, 0.82, dir.y) * twinkle * 0.55;
      }
    }

    // Below horizon ocean/city bounce for smooth PMREM reflections
    if (dir.y < 0.0) {
      vec3 oceanBounce = vec3(0.18, 0.22, 0.36);
      col = mix(horizonCol * 0.78, oceanBounce, smoothstep(0.0, -0.22, dir.y));
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export type Atmosphere = 'sunset' | 'daylight';

export class RendererManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly skyMesh: THREE.Mesh;

  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private skyUniforms: { uSunDir: { value: THREE.Vector3 }; uTime: { value: number } };
  private quality: GraphicsQuality = 'high';
  private atmosphere: Atmosphere = 'sunset';
  // dynamic resolution: render scale 0.55..1 of the preset's pixel ratio, adjusted to hold ~50+ fps
  private renderScale = 1;
  /** Cockpit view: render at full device resolution (interior details are right in front of the camera) */
  private detailBoost = false;
  /** booking showroom: full resolution, no adaptive downscaling */
  private showroom = false;
  private frameTimeAcc = 0;
  private frameCount = 0;
  private readonly sunDirection = SUN_DIRECTION.clone();
  private hemiLight!: THREE.HemisphereLight;
  private sunsetAccentLights: THREE.DirectionalLight[] = [];
  private gradePass!: ShaderPass;
  private sunFlare: THREE.Object3D | null = null;
  private readonly container: HTMLElement;

  constructor(container: HTMLElement, initialQuality: GraphicsQuality = 'high') {
    this.container = container;
    this.quality = initialQuality;
    const preset = GRAPHICS_PRESETS[initialQuality];

    this.renderer = new THREE.WebGLRenderer({
      antialias: preset.antialias,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, preset.maxPixelRatio));
    this.renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight
    );
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = preset.shadowsEnabled;
    // plain PCF: much cheaper than PCFSoft, still soft enough with a 2k map
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    // Warm Miami sunset rose-peach atmospheric haze
    this.scene.fog = new THREE.Fog('#df8378', preset.fogNear, preset.fogFar);

    const aspect =
      (container.clientWidth || window.innerWidth) /
      Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(60, aspect, 0.25, 950);

    // Iconic Vice City sunset sky dome
    this.skyUniforms = {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uTime: { value: 0 },
    };
    const skyGeo = new THREE.SphereGeometry(560, 36, 26);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);

    // Bake sunset sky dome into PMREM environment reflections
    this.bakeEnvironmentMap();

    // Lush coral-pink sky bounce & cool twilight-violet shadow fill (classic GTA sunset contrast)
    const hemiLight = new THREE.HemisphereLight('#ff9680', '#382c54', 1.05);
    this.hemiLight = hemiLight;
    this.scene.add(hemiLight);

    // Primary blazing golden-hour directional sunlight casting long shadows across Ocean Drive & beach
    this.sunLight = new THREE.DirectionalLight('#ffba7a', 3.15);
    this.sunLight.position.copy(SUN_DIRECTION).multiplyScalar(210);
    this.sunLight.castShadow = preset.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 450;
    const shadowExtent = 138;
    this.sunLight.shadow.camera.left = -shadowExtent;
    this.sunLight.shadow.camera.right = shadowExtent;
    this.sunLight.shadow.camera.top = shadowExtent;
    this.sunLight.shadow.camera.bottom = -shadowExtent;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    // shadow-only proxies (cars) live on layer 1, which only the shadow camera renders
    this.sunLight.shadow.camera.layers.enable(1);

    // Cool turquoise-pink ocean bounce rim light from the east
    const oceanRim = new THREE.DirectionalLight('#86c8e8', 0.58);
    oceanRim.position.set(140, 34, -20);
    this.scene.add(oceanRim);

    // Subtle sunset-magenta atmospheric rim from the north
    const duskFill = new THREE.DirectionalLight('#f27ca6', 0.35);
    duskFill.position.set(-20, 42, -140);
    this.scene.add(duskFill);
    this.sunsetAccentLights = [oceanRim, duskFill];

    // Post-processing pipeline (dreamy sunset bloom + ACES Filmic)
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    // half-float target for the post chain (MSAA here costs ~40 % frame time, so lines are made
    // wide enough instead, see streetDetails / SixtPopup)
    const composerTarget = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType });
    this.composer = new EffectComposer(this.renderer, composerTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      preset.bloomStrength,
      preset.bloomRadius,
      preset.bloomThreshold
    );
    this.bloomPass.enabled = preset.bloomEnabled;
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    // cinematic colour grade (daylight / GTA look only)
    this.gradePass = new ShaderPass(GtaGradeShader);
    this.gradePass.enabled = false;
    this.composer.addPass(this.gradePass);
  }

  /**
   * Per-map lighting mood. 'sunset' = Miami golden hour (default),
   * 'daylight' = clear late afternoon with blue sky (Munich).
   */
  public setAtmosphere(atmosphere: Atmosphere): void {
    if (atmosphere === this.atmosphere) return;
    this.atmosphere = atmosphere;
    if (atmosphere !== 'daylight') return;

    this.sunDirection.copy(GTA_SUN_DIRECTION);
    this.skyUniforms.uSunDir.value.copy(GTA_SUN_DIRECTION);
    const skyMat = this.skyMesh.material as THREE.ShaderMaterial;
    skyMat.fragmentShader = GTA_SKY_FRAGMENT_SHADER;
    skyMat.needsUpdate = true;

    this.renderer.toneMappingExposure = GTA_LIGHTING.exposure;
    this.sunLight.color.set(GTA_LIGHTING.sunColor);
    this.sunLight.intensity = GTA_LIGHTING.sunIntensity;
    this.sunLight.position.copy(GTA_SUN_DIRECTION).multiplyScalar(210);
    this.hemiLight.color.set(GTA_LIGHTING.hemiSky);
    this.hemiLight.groundColor.set(GTA_LIGHTING.hemiGround);
    this.hemiLight.intensity = GTA_LIGHTING.hemiIntensity;
    // Keep world lighting clean golden-hour sunset (disable pink/purple wash lights over buildings & roads)
    if (this.sunsetAccentLights[0]) {
      this.sunsetAccentLights[0].color.set('#ffe2c2');
      this.sunsetAccentLights[0].intensity = 0.22;
      this.sunsetAccentLights[0].visible = true;
    }
    if (this.sunsetAccentLights[1]) {
      this.sunsetAccentLights[1].visible = false;
    }
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.set(GTA_LIGHTING.fog);

    this.gradePass.enabled = true;
    this.sunFlare = createSunFlare();
    this.scene.add(this.sunFlare);

    if (this.envRenderTarget) this.envRenderTarget.dispose();
    this.bakeEnvironmentMap();
    this.setQuality(this.quality); // re-applies fog distances and bloom for this atmosphere
  }

  private bakeEnvironmentMap(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    const envSkyGeo = new THREE.SphereGeometry(50, 24, 16);
    const envSkyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: this.atmosphere === 'daylight' ? GTA_SKY_FRAGMENT_SHADER : SKY_FRAGMENT_SHADER,
      uniforms: {
        uSunDir: { value: this.sunDirection.clone() },
        uTime: { value: 0 },
      },
      side: THREE.BackSide,
    });
    envScene.add(new THREE.Mesh(envSkyGeo, envSkyMat));
    this.envRenderTarget = pmrem.fromScene(envScene, 0.03);
    this.scene.environment = this.envRenderTarget.texture;
    envSkyGeo.dispose();
    envSkyMat.dispose();
    pmrem.dispose();
  }

  public setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const preset = GRAPHICS_PRESETS[quality];
    this.renderScale = 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, preset.maxPixelRatio));
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio, preset.maxPixelRatio));
    this.renderer.shadowMap.enabled = preset.shadowsEnabled;
    this.sunLight.castShadow = preset.shadowsEnabled;
    if (this.sunLight.shadow.mapSize.x !== preset.shadowMapSize) {
      this.sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    this.bloomPass.enabled = preset.bloomEnabled;
    this.bloomPass.strength = preset.bloomStrength;
    this.bloomPass.radius = preset.bloomRadius;
    // Let Vice City neon signs, glowing windows, streetlights and sunset highlights bloom nicely
    this.bloomPass.threshold = this.atmosphere === 'daylight' ? Math.max(0.84, preset.bloomThreshold) : preset.bloomThreshold;
    if (this.atmosphere === 'daylight') this.bloomPass.strength = preset.bloomStrength * 1.02;
    if (this.scene.fog instanceof THREE.Fog) {
      if (this.atmosphere === 'daylight') {
        // Shorter draw distance on the big city map: everything beyond the far plane is not
        // drawn at all, and the haze fades distant buildings out well before that.
        const drawDistance = { low: 420, medium: 520, high: 620 }[this.quality];
        this.camera.far = drawDistance;
        this.camera.updateProjectionMatrix();
        this.skyMesh.scale.setScalar((drawDistance * 0.9) / 560); // sky dome inside the far plane
        this.scene.fog.near = drawDistance * 0.22;
        this.scene.fog.far = drawDistance - 30;
      } else {
        this.scene.fog.near = preset.fogNear;
        this.scene.fog.far = preset.fogFar;
      }
    }
    this.resize();
  }

  /** Call once per frame with the frame time; lowers / raises the render resolution as needed */
  public adaptResolution(frameDt: number): void {
    this.frameTimeAcc += frameDt;
    this.frameCount++;
    // judge over 2 s windows: every change rebuilds the render targets (a visible hitch itself)
    if (this.frameTimeAcc < 2.0) return;
    const avg = this.frameTimeAcc / this.frameCount;
    this.frameTimeAcc = 0;
    this.frameCount = 0;
    if (this.showroom) return;
    const floor = this.detailBoost ? 0.85 : 0.6;
    let next = this.renderScale;
    // wide dead band (50..75 fps) so the resolution does not oscillate
    if (avg > 1 / 50) next = Math.max(floor, this.renderScale - (avg > 1 / 35 ? 0.15 : 0.1));
    else if (avg < 1 / 75) next = Math.min(1, this.renderScale + 0.1);
    if (Math.abs(next - this.renderScale) > 0.001) {
      this.renderScale = next;
      this.applyPixelRatio();
    }
  }

  /** Higher resolution while sitting in the car (cockpit camera) */
  public setDetailBoost(on: boolean): void {
    if (on === this.detailBoost) return;
    this.detailBoost = on;
    if (on) this.renderScale = Math.max(this.renderScale, 0.85);
    this.applyPixelRatio();
  }

  /** Booking showroom: render the car at full resolution (up to 2x device pixels) */
  public setShowroomQuality(on: boolean): void {
    if (on === this.showroom) return;
    this.showroom = on;
    if (on) this.renderScale = 1;
    this.frameTimeAcc = 0;
    this.frameCount = 0;
    this.applyPixelRatio();
  }

  public getMaxAnisotropy(): number {
    return this.renderer.capabilities.getMaxAnisotropy();
  }

  private applyPixelRatio(): void {
    const preset = GRAPHICS_PRESETS[this.quality];
    // cockpit: up to the full device pixel ratio (max 2) instead of the preset cap
    const cap = this.detailBoost || this.showroom ? Math.max(preset.maxPixelRatio, 2) : preset.maxPixelRatio;
    const ratio = Math.min(window.devicePixelRatio, cap) * this.renderScale;
    this.renderer.setPixelRatio(ratio);
    this.composer.setPixelRatio(ratio);
    this.resize();
  }

  /**
   * Uploads the given objects (geometry, textures, shaders) to the GPU by rendering them once with
   * culling disabled, so switching them on later (e.g. full car models) does not stall a frame.
   */
  public prewarm(objects: THREE.Object3D[]): void {
    const changed: Array<{ o: THREE.Object3D; culled: boolean; visible: boolean }> = [];
    for (const root of objects) {
      root.traverse((o) => {
        changed.push({ o, culled: o.frustumCulled, visible: o.visible });
        o.frustumCulled = false;
        o.visible = true;
      });
    }
    this.renderer.compile(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
    for (const c of changed) {
      c.o.frustumCulled = c.culled;
      c.o.visible = c.visible;
    }
  }

  public getQuality(): GraphicsQuality {
    return this.quality;
  }

  public resize(): void {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
  }

  /**
   * Large maps: keep the sun's shadow frustum centred on the player (snapped to shadow texels
   * so shadows do not shimmer while moving).
   */
  public setShadowFocus(x: number, z: number): void {
    const cam = this.sunLight.shadow.camera;
    const texel = ((cam.right - cam.left) / this.sunLight.shadow.mapSize.x) * 4;
    const sx = Math.round(x / texel) * texel;
    const sz = Math.round(z / texel) * texel;
    this.sunLight.target.position.set(sx, 0, sz);
    this.sunLight.position.set(sx, 0, sz).addScaledVector(this.sunDirection, 210);
  }

  public render(elapsedTime: number): void {
    // count draw calls of all passes of one frame (scene, shadows, bloom, grade)
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.skyUniforms.uTime.value = elapsedTime;
    this.skyMesh.position.copy(this.camera.position);
    if (this.sunFlare) this.sunFlare.position.copy(this.camera.position).addScaledVector(this.sunDirection, 800);

    if (this.bloomPass.enabled || this.gradePass.enabled) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    this.composer.dispose();
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
    }
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
