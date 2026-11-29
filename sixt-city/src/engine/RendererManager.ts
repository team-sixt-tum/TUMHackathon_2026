import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import { createSunFlare, GTA_LIGHTING, GTA_SKY_FRAGMENT_SHADER, GTA_SUN_DIRECTION, GtaGradeShader } from './gtaLook';
import { GRAPHICS_PRESETS } from '../config/graphicsPresets';
import { patchDormantPointLights } from './shaderPatches';

// before the first shader is compiled
patchDormantPointLights();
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

  private composer: EffectComposer | null = null;
  private composerTarget: THREE.WebGLRenderTarget | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private skyUniforms: { uSunDir: { value: THREE.Vector3 }; uTime: { value: number }; uIntroCalm: { value: number } };
  private quality: GraphicsQuality = 'high';
  private atmosphere: Atmosphere = 'sunset';
  private introMood = false;
  private readonly mobileMode: boolean;
  private readonly directRender: boolean;
  // dynamic resolution: render scale 0.55..1 of the preset's pixel ratio, adjusted to hold ~50+ fps
  private renderScale = 1;
  /** Cockpit view: render at full device resolution (interior details are right in front of the camera) */
  private detailBoost = false;
  /** booking showroom: full resolution, no adaptive downscaling */
  private showroom = false;
  private contextLost = false;
  private onContextChange: ((lost: boolean) => void) | null = null;
  private lastResizeW = 0;
  private lastResizeH = 0;
  private lastResizeDpr = 0;
  private renderFrameIndex = 0;
  private frameTimeAcc = 0;
  private frameCount = 0;
  private readonly sunDirection = SUN_DIRECTION.clone();
  /** sky/ground fill light (the cabin mirror brightens it while rendering the dark interior) */
  public hemiLight!: THREE.HemisphereLight;
  private sunsetAccentLights: THREE.DirectionalLight[] = [];
  private gradePass: OutputPass | null = null;
  private gradeOn = false;
  private fxaaPass: ShaderPass | null = null;
  private sunFlare: THREE.Object3D | null = null;
  /** Drawn after everything else, on top of the finished picture (UI that lives in the 3D view) */
  public readonly overlayScene = new THREE.Scene();
  private readonly container: HTMLElement;
  private readonly onContextLostBound: (e: Event) => void;
  private readonly onContextRestoredBound: () => void;

  constructor(
    container: HTMLElement,
    initialQuality: GraphicsQuality = 'high',
    initialAtmosphere: Atmosphere = 'sunset',
    mobileMode = false
  ) {
    this.container = container;
    this.quality = initialQuality;
    this.atmosphere = initialAtmosphere;
    this.mobileMode = mobileMode;
    const preset = GRAPHICS_PRESETS[initialQuality];
    const isDaylight = initialAtmosphere === 'daylight';
    if (isDaylight) this.sunDirection.copy(GTA_SUN_DIRECTION);

    // EffectComposer renders into an offscreen HalfFloat render target (non-MSAA), so allocating
    // a default MSAA backbuffer wastes tens of MB of unified GPU memory on Apple Silicon.
    // On mobile phones we skip EffectComposer & HalfFloat FBOs entirely and render directly to
    // the default backbuffer with native ACESFilmicToneMapping + sRGB output.
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: mobileMode ? 'default' : 'high-performance',
      stencil: false,
    });
    const maxDpr = mobileMode ? Math.min(preset.maxPixelRatio, 1.0) : preset.maxPixelRatio;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.setSize(
      Math.max(1, container.clientWidth || window.innerWidth),
      Math.max(1, container.clientHeight || window.innerHeight)
    );
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = isDaylight ? GTA_LIGHTING.exposure : 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = preset.shadowsEnabled;
    if (this.mobileMode && preset.shadowsEnabled) {
      // Refresh shadows every 2nd frame on mobile to halve shadow-pass draw calls & vertex load
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
    }
    // Mobile tiled GPUs (Adreno/Mali) struggle with 9-tap PCFSoftShadowMap; plain PCFShadowMap is
    // 3x faster and avoids watchdog timeouts while preserving crisp car/building shadows.
    this.renderer.shadowMap.type =
      mobileMode || /[?&]hardshadow\b/.test(location.search) ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // Verify HalfFloat render-target capability before allocating EffectComposer FBOs
    const gl = this.renderer.getContext();
    const supportsHalfFloatRt =
      this.renderer.capabilities.isWebGL2
        ? Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
        : Boolean(gl.getExtension('EXT_color_buffer_half_float') && gl.getExtension('OES_texture_half_float'));
    this.directRender = mobileMode || !supportsHalfFloatRt;

    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      console.warn('[RendererManager] WebGL context lost — pausing render loop until restored');
      this.onContextChange?.(true);
    };
    this.onContextRestoredBound = () => {
      this.contextLost = false;
      console.info('[RendererManager] WebGL context restored — rebuilding environment & render targets');
      if (this.mobileMode) {
        // After a mobile GPU reset, recover conservatively so the context stays stable
        this.renderScale = Math.min(this.renderScale, 0.75);
      }
      if (this.envRenderTarget) {
        this.envRenderTarget.dispose();
        this.envRenderTarget = null;
      }
      this.lastResizeW = 0;
      this.lastResizeH = 0;
      this.bakeEnvironmentMap();
      this.applyPixelRatio();
      this.onContextChange?.(false);
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestoredBound, false);

    this.scene = new THREE.Scene();
    const drawDistance = mobileMode
      ? { low: 300, medium: 340, high: 400 }[initialQuality]
      : { low: 420, medium: 520, high: 620 }[initialQuality];
    this.scene.fog = isDaylight
      ? new THREE.Fog(GTA_LIGHTING.fog, drawDistance * 0.22, drawDistance - 30)
      : new THREE.Fog('#df8378', preset.fogNear, preset.fogFar);

    const aspect =
      (container.clientWidth || window.innerWidth) /
      Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(60, aspect, 0.25, isDaylight ? drawDistance : 950);

    // Sky dome (matches initial atmosphere directly so we never bake PMREM twice)
    this.skyUniforms = {
      uSunDir: { value: this.sunDirection.clone() },
      uTime: { value: 0 },
      uIntroCalm: { value: 0 },
    };
    const skyGeo = new THREE.SphereGeometry(560, mobileMode ? 24 : 36, mobileMode ? 16 : 26);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: isDaylight ? GTA_SKY_FRAGMENT_SHADER : SKY_FRAGMENT_SHADER,
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    if (isDaylight) this.skyMesh.scale.setScalar((drawDistance * 0.9) / 560);
    this.scene.add(this.skyMesh);

    // Bake sky dome into PMREM environment reflections once
    this.bakeEnvironmentMap();

    const hemiLight = isDaylight
      ? new THREE.HemisphereLight(GTA_LIGHTING.hemiSky, GTA_LIGHTING.hemiGround, GTA_LIGHTING.hemiIntensity)
      : new THREE.HemisphereLight('#ff9680', '#382c54', 1.05);
    this.hemiLight = hemiLight;
    this.scene.add(hemiLight);

    this.sunLight = new THREE.DirectionalLight(
      isDaylight ? GTA_LIGHTING.sunColor : '#ffba7a',
      isDaylight ? GTA_LIGHTING.sunIntensity : 3.15
    );
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(210);
    this.sunLight.castShadow = preset.shadowsEnabled;
    const shadowSize = mobileMode ? Math.min(preset.shadowMapSize, 512) : preset.shadowMapSize;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 450;
    const shadowExtent = mobileMode ? 96 : 138;
    this.sunLight.shadow.camera.left = -shadowExtent;
    this.sunLight.shadow.camera.right = shadowExtent;
    this.sunLight.shadow.camera.top = shadowExtent;
    this.sunLight.shadow.camera.bottom = -shadowExtent;
    this.sunLight.shadow.bias = -0.0008;
    this.sunLight.shadow.normalBias = 0.11;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    // shadow-only proxies (cars) live on layer 1, which only the shadow camera renders
    this.sunLight.shadow.camera.layers.enable(1);

    const oceanRim = new THREE.DirectionalLight('#86c8e8', 0.58);
    oceanRim.position.set(140, 34, -20);
    oceanRim.visible = !isDaylight;
    this.scene.add(oceanRim);

    const duskFill = new THREE.DirectionalLight('#f27ca6', 0.35);
    duskFill.position.set(-20, 42, -140);
    duskFill.visible = !isDaylight;
    this.scene.add(duskFill);
    this.sunsetAccentLights = [oceanRim, duskFill];

    // Lensflare calls gl.copyTexImage2D every frame to read framebuffer occlusion — skip on mobile
    // where tile-based GPUs stall or lose context on per-frame framebuffer readbacks.
    if (isDaylight && !mobileMode) {
      this.sunFlare = createSunFlare();
      this.scene.add(this.sunFlare);
    }

    // Post-processing pipeline (desktop only: bloom + ACES Filmic + daylight grade + FXAA)
    if (!this.directRender) {
      const width = Math.max(1, container.clientWidth || window.innerWidth);
      const height = Math.max(1, container.clientHeight || window.innerHeight);
      // half-float target for the post chain. 4x MSAA smooths car bodies / wheel arches / trims
      // (FXAA alone leaves them lumpy); costs some frame time, the adaptive scale absorbs it
      this.composerTarget = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType,
        samples: this.mobileMode ? 0 : 4,
      });
      this.composer = new EffectComposer(this.renderer, this.composerTarget);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      // Half-resolution bloom cuts blur VRAM & Metal fill-rate by 75% with identical soft glow
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5))),
        isDaylight ? preset.bloomStrength * 0.85 : preset.bloomStrength,
        preset.bloomRadius,
        isDaylight ? Math.max(0.92, preset.bloomThreshold) : preset.bloomThreshold
      );
      this.bloomPass.enabled = preset.bloomEnabled;
      this.composer.addPass(this.bloomPass);
      // tone mapping + sRGB + the cinematic colour grade (daylight / GTA look only) in ONE
      // full-screen pass: same maths as OutputPass followed by the grade pass, one write less
      this.gradePass = createGradedOutputPass();
      this.setGrade(isDaylight);
      this.composer.addPass(this.gradePass);
      // edge anti-aliasing on the final (tone-mapped, sRGB) image: the post chain renders without
      // MSAA, so without this every car trim, wheel arch and road marking shows stair steps
      this.fxaaPass = new ShaderPass(FXAAShader);
      this.fxaaPass.enabled = !/[?&]noaa\b/.test(location.search);
      this.composer.addPass(this.fxaaPass);
    }
    this.resize();
  }

  public setContextChangeHandler(fn: ((lost: boolean) => void) | null): void {
    this.onContextChange = fn;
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
    // Keep only 1 directional light on the large city map (same as original Munich) for smooth 60 FPS!
    for (const l of this.sunsetAccentLights) l.visible = false;
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.set(GTA_LIGHTING.fog);

    this.setGrade(true);
    if (!this.sunFlare && !this.mobileMode) {
      this.sunFlare = createSunFlare();
      this.scene.add(this.sunFlare);
    }

    if (this.envRenderTarget) this.envRenderTarget.dispose();
    this.bakeEnvironmentMap();
    this.setQuality(this.quality); // re-applies fog distances and bloom for this atmosphere
    if (this.introMood) this.applyIntroMood();
  }

  /**
   * Soft rose-tinted GTA sunset lighting for the intro cutscene (noticeably Vice City / GTA VI
   * sunset without being as intense as the full city atmosphere). Reuses existing lights and
   * uniforms so toggling causes zero shader recompiles.
   */
  public setIntroMood(active: boolean): void {
    if (this.introMood === active) return;
    this.introMood = active;
    this.applyIntroMood();
  }

  private applyIntroMood(): void {
    const uniforms = this.gradePass ? (this.gradePass.uniforms as Record<string, THREE.IUniform>) : null;
    if (this.introMood) {
      this.skyUniforms.uIntroCalm.value = 1;
      this.sunLight.color.set('#ffa38c');
      this.sunLight.intensity = 3.45;
      this.hemiLight.color.set('#ffbfd6');
      this.hemiLight.groundColor.set('#5a425b');
      this.hemiLight.intensity = 1.18;
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.set('#e4a6b5');
      this.setGrade(true);
      if (uniforms) {
        uniforms.uContrast.value = 1.08;
        uniforms.uSaturation.value = 1.14;
        (uniforms.uLift.value as THREE.Vector3).set(0.015, 0.004, 0.017);
        (uniforms.uGain.value as THREE.Vector3).set(1.05, 0.97, 0.99);
        uniforms.uVignette.value = 0.24;
      }
      return;
    }

    this.skyUniforms.uIntroCalm.value = 0;
    const isDaylight = this.atmosphere === 'daylight';
    this.sunLight.color.set(isDaylight ? GTA_LIGHTING.sunColor : '#ffba7a');
    this.sunLight.intensity = isDaylight ? GTA_LIGHTING.sunIntensity : 3.15;
    this.hemiLight.color.set(isDaylight ? GTA_LIGHTING.hemiSky : '#ff9680');
    this.hemiLight.groundColor.set(isDaylight ? GTA_LIGHTING.hemiGround : '#382c54');
    this.hemiLight.intensity = isDaylight ? GTA_LIGHTING.hemiIntensity : 1.05;
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.set(isDaylight ? GTA_LIGHTING.fog : '#df8378');
    }
    this.setGrade(isDaylight);
    if (!uniforms) return;
    const g = GtaGradeShader.uniforms;
    uniforms.uContrast.value = g.uContrast.value;
    uniforms.uSaturation.value = g.uSaturation.value;
    (uniforms.uLift.value as THREE.Vector3).copy(g.uLift.value);
    (uniforms.uGain.value as THREE.Vector3).copy(g.uGain.value);
    uniforms.uVignette.value = g.uVignette.value;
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
        uIntroCalm: { value: 0 },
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
    const maxDpr = this.mobileMode ? Math.min(preset.maxPixelRatio, 1.0) : preset.maxPixelRatio;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.renderer.setPixelRatio(dpr);
    this.composer?.setPixelRatio(dpr);
    this.renderer.shadowMap.enabled = preset.shadowsEnabled;
    if (this.mobileMode && preset.shadowsEnabled) {
      // Refresh shadows every 2nd frame on mobile to halve shadow-pass draw calls & vertex load
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.sunLight.castShadow = preset.shadowsEnabled;
    const targetShadowSize = this.mobileMode ? Math.min(preset.shadowMapSize, 512) : preset.shadowMapSize;
    if (this.sunLight.shadow.mapSize.x !== targetShadowSize) {
      this.sunLight.shadow.mapSize.set(targetShadowSize, targetShadowSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    if (this.bloomPass) {
      this.bloomPass.enabled = preset.bloomEnabled;
      this.bloomPass.strength = preset.bloomStrength;
      this.bloomPass.radius = preset.bloomRadius;
      // Let Vice City neon signs, glowing windows, streetlights and sunset highlights bloom nicely
      this.bloomPass.threshold = this.atmosphere === 'daylight' ? Math.max(0.84, preset.bloomThreshold) : preset.bloomThreshold;
      if (this.atmosphere === 'daylight') this.bloomPass.strength = preset.bloomStrength * 1.02;
    }
    if (this.scene.fog instanceof THREE.Fog) {
      if (this.atmosphere === 'daylight') {
        // Lean draw distance on the big city map: fades distant buildings smoothly into warm sunset haze
        const drawDistance = this.mobileMode
          ? { low: 280, medium: 320, high: 380 }[this.quality]
          : { low: 340, medium: 420, high: 490 }[this.quality];
        this.camera.far = drawDistance;
        this.camera.updateProjectionMatrix();
        this.skyMesh.scale.setScalar((drawDistance * 0.9) / 560); // sky dome inside the far plane
        this.scene.fog.near = drawDistance * 0.24;
        this.scene.fog.far = drawDistance - 25;
      } else {
        this.scene.fog.near = preset.fogNear;
        this.scene.fog.far = preset.fogFar;
      }
    }
    this.resize(true);
  }

  /** Call once per frame with the frame time; lowers / raises the render resolution as needed */
  public adaptResolution(frameDt: number): void {
    if (this.contextLost) return;
    this.frameTimeAcc += frameDt;
    this.frameCount++;
    // Judge over 4.5 s windows so FBO rebuilds rarely trigger mid-drive
    if (this.frameTimeAcc < 4.5) return;
    const avg = this.frameTimeAcc / this.frameCount;
    this.frameTimeAcc = 0;
    this.frameCount = 0;
    if (this.showroom) return;
    const floor = this.mobileMode ? 0.65 : this.detailBoost ? 1 : 0.82;
    let next = this.renderScale;
    // wide dead band so the resolution does not oscillate
    const slowThreshold = this.mobileMode ? 1 / 32 : 1 / 45;
    const fastThreshold = this.mobileMode ? 1 / 52 : 1 / 70;
    if (avg > slowThreshold) next = Math.max(floor, this.renderScale - (avg > 1 / 24 ? 0.15 : 0.1));
    else if (avg < fastThreshold) next = Math.min(1, this.renderScale + 0.1);
    if (Math.abs(next - this.renderScale) > 0.001) {
      this.renderScale = next;
      this.applyPixelRatio();
    }
  }

  /** Higher resolution while sitting in the car (cockpit camera) */
  public setDetailBoost(on: boolean): void {
    if (on === this.detailBoost) return;
    this.detailBoost = on;
    if (on && !this.mobileMode) this.renderScale = 1;
    this.applyPixelRatio();
  }

  /** Booking showroom: render the car at crisp resolution (capped to protect Retina GPU memory) */
  public setShowroomQuality(on: boolean): void {
    if (on === this.showroom) return;
    this.showroom = on;
    if (on && !this.mobileMode) this.renderScale = 1;
    this.frameTimeAcc = 0;
    this.frameCount = 0;
    this.applyPixelRatio();
  }

  private setGrade(on: boolean): void {
    this.gradeOn = on;
    if (this.gradePass) {
      (this.gradePass.uniforms as Record<string, THREE.IUniform>).uGrade.value = on ? 1 : 0;
    }
  }

  /** measurement only: switch bloom / shadow rendering */
  public debugFeature(feature: 'bloom' | 'shadows', on: boolean): void {
    if (feature === 'bloom') {
      if (this.bloomPass) this.bloomPass.enabled = on;
    } else {
      this.renderer.shadowMap.autoUpdate = on;
      this.sunLight.castShadow = on;
    }
  }

  public getMaxAnisotropy(): number {
    return this.renderer.capabilities.getMaxAnisotropy();
  }

  public isContextLost(): boolean {
    return this.contextLost;
  }

  public isDirectRender(): boolean {
    return this.directRender;
  }

  private applyPixelRatio(): void {
    const preset = GRAPHICS_PRESETS[this.quality];
    // On mobile, strictly cap DPR at <= 1.0 even in cockpit/showroom to avoid 4x-9x fragment/VRAM
    // spikes on high-DPI (3x) phones. Desktop keeps full Retina cockpit/showroom crispness.
    const cap = this.mobileMode
      ? Math.min(preset.maxPixelRatio, 1.0)
      : this.showroom
        ? Math.max(preset.maxPixelRatio, 1.75)
        : this.detailBoost
          ? Math.max(preset.maxPixelRatio, 2)
          : preset.maxPixelRatio;
    const ratio = Math.min(window.devicePixelRatio || 1, cap) * this.renderScale;
    this.renderer.setPixelRatio(ratio);
    this.composer?.setPixelRatio(ratio);
    this.resize(true);
  }

  /**
   * Uploads the given objects (geometry, textures, shaders) to the GPU in small batches so we
   * never submit millions of triangles in a single Metal command buffer (which can trigger
   * macOS GPU watchdog timeouts or unified memory spikes on Apple Silicon).
   */
  public async prewarmAsync(
    objects: THREE.Object3D[],
    isAborted: () => boolean = () => false,
    batchSize = 3,
    onProgress?: (fraction: number) => void
  ): Promise<void> {
    if (this.contextLost || isAborted()) return;
    // Compile all active materials once before drawing
    this.renderer.compile(this.scene, this.camera);
    const total = Math.max(1, objects.length);
    for (let i = 0; i < objects.length; i += batchSize) {
      if (this.contextLost || isAborted()) return;
      const slice = objects.slice(i, i + batchSize);
      const changed: Array<{ o: THREE.Object3D; culled: boolean; visible: boolean }> = [];
      for (const root of slice) {
        root.traverse((o) => {
          changed.push({ o, culled: o.frustumCulled, visible: o.visible });
          o.frustumCulled = false;
          o.visible = true;
        });
      }
      this.renderer.render(this.scene, this.camera);
      for (const c of changed) {
        c.o.frustumCulled = c.culled;
        c.o.visible = c.visible;
      }
      onProgress?.(Math.min(1, (i + slice.length) / total));
      // Yield a frame between batches so Metal flushes command buffers cleanly
      await new Promise((r) => setTimeout(r, 16));
    }
  }

  /** Compile every material in the scene once (part of the prewarm, see GameEngine.runWarmStep) */
  public compileScene(): void {
    if (!this.contextLost) this.renderer.compile(this.scene, this.camera);
  }

  /** One synchronous prewarm batch: draw the scene with these objects forced on screen */
  public prewarmSlice(objects: THREE.Object3D[]): void {
    if (this.contextLost) return;
    const changed: Array<{ o: THREE.Object3D; culled: boolean; visible: boolean }> = [];
    for (const root of objects) {
      root.traverse((o) => {
        // On mobile, skip forcing high-poly hidden cabin interiors on during prewarm
        if (this.mobileMode && o.userData?.interior) return;
        changed.push({ o, culled: o.frustumCulled, visible: o.visible });
        o.frustumCulled = false;
        o.visible = true;
      });
    }
    this.renderer.render(this.scene, this.camera);
    for (const c of changed) {
      c.o.frustumCulled = c.culled;
      c.o.visible = c.visible;
    }
  }

  public getQuality(): GraphicsQuality {
    return this.quality;
  }

  public resize(force = false): void {
    if (this.contextLost) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    if (width < 2 || height < 2) return;
    const dpr = this.renderer.getPixelRatio();
    // Deduplicate redundant mobile resize / visualViewport events so the drawing buffer is never
    // unnecessarily reallocated during browser URL-bar animations.
    if (!force && width === this.lastResizeW && height === this.lastResizeH && Math.abs(dpr - this.lastResizeDpr) < 0.001) {
      return;
    }
    this.lastResizeW = width;
    this.lastResizeH = height;
    this.lastResizeDpr = dpr;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setSize(width, height);
      if (this.fxaaPass) {
        (this.fxaaPass.material as THREE.ShaderMaterial).uniforms.resolution.value.set(
          1 / (width * dpr),
          1 / (height * dpr)
        );
      }
      if (this.bloomPass) {
        // Keep UnrealBloomPass blur pyramid at half backing resolution (75% less bloom VRAM & fill-rate)
        this.bloomPass.setSize(
          Math.max(1, Math.floor(width * dpr * 0.5)),
          Math.max(1, Math.floor(height * dpr * 0.5))
        );
      }
    }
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
    if (this.contextLost) return;
    // count draw calls of all passes of one frame (scene, shadows, bloom, grade)
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.renderFrameIndex++;
    if (this.mobileMode && this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = (this.renderFrameIndex & 1) === 0;
    }
    this.skyUniforms.uTime.value = elapsedTime;
    this.skyMesh.position.copy(this.camera.position);
    if (this.sunFlare) this.sunFlare.position.copy(this.camera.position).addScaledVector(this.sunDirection, 800);

    if (this.composer && ((this.bloomPass?.enabled ?? false) || this.gradeOn || (this.fxaaPass?.enabled ?? false))) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    if (this.overlayScene.children.length > 0) {
      const r = this.renderer;
      const auto = r.autoClear;
      r.autoClear = false;
      r.clearDepth();
      r.render(this.overlayScene, this.camera);
      r.autoClear = auto;
    }
  }

  public dispose(): void {
    this.onContextChange = null;
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound, false);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestoredBound, false);
    this.bloomPass?.dispose();
    this.gradePass?.dispose();
    this.fxaaPass?.dispose();
    this.composer?.dispose();
    this.composerTarget?.dispose();
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

/** OutputPass (tone mapping + output colour space) with the GTA colour grade appended */
function createGradedOutputPass(): OutputPass {
  const pass = new OutputPass();
  const g = GtaGradeShader.uniforms;
  Object.assign(pass.uniforms as Record<string, THREE.IUniform>, {
    uGrade: { value: 0 },
    uContrast: { value: g.uContrast.value },
    uSaturation: { value: g.uSaturation.value },
    uLift: { value: g.uLift.value.clone() },
    uGain: { value: g.uGain.value.clone() },
    uVignette: { value: g.uVignette.value },
  });
  const mat = pass.material as THREE.ShaderMaterial;
  const fs = mat.fragmentShader;
  const end = fs.lastIndexOf('}');
  // raw shader: declarations go after its precision statement
  const head = fs.slice(0, end).replace(
    'uniform sampler2D tDiffuse;',
    `uniform sampler2D tDiffuse;
uniform float uGrade;
uniform float uContrast;
uniform float uSaturation;
uniform vec3 uLift;
uniform vec3 uGain;
uniform float uVignette;`
  );
  mat.fragmentShader =
    head +
    `
  if (uGrade > 0.5) {
    vec3 col = gl_FragColor.rgb;
    float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(l), col, uSaturation);
    col = (col - 0.5) * uContrast + 0.5;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col += uLift * (1.0 - smoothstep(0.0, 0.55, lum));
    col *= mix(vec3(1.0), uGain, smoothstep(0.35, 1.0, lum));
    vec2 d = (vUv - 0.5) * vec2(1.15, 1.0);
    col *= 1.0 - uVignette * smoothstep(0.30, 0.85, length(d) * 1.3);
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), gl_FragColor.a);
  }
` +
    fs.slice(end);
  return pass;
}
