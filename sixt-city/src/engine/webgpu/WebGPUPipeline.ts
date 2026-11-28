/* WebGPURenderer path of RendererManager: renderer, post chain (bloom + ACES output + GTA grade),
 * sky node material, environment bake and lens flare. Only loaded with ?webgpu. */
import * as THREE from 'three';
import * as GPU from 'three/webgpu';
import * as TSL_ from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { LensflareMesh, LensflareElement } from 'three/examples/jsm/objects/LensflareMesh.js';
import { GtaGradeShader } from '../gtaLook';
import { createSkyNodeMaterial, gradeNode, SkyUniforms } from './tslSky';
import { WEBGPU_FORCE_WEBGL } from '../renderBackend';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TSL = TSL_ as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

export function createWebGPURenderer(): GPU.WebGPURenderer {
  return new GPU.WebGPURenderer({
    // the scene renders into the (non-MSAA) post-processing target anyway, like the WebGL composer
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
    forceWebGL: WEBGPU_FORCE_WEBGL,
  } as ConstructorParameters<typeof GPU.WebGPURenderer>[0]);
}

export class WebGPUPost {
  private readonly post: GPU.PostProcessing;
  private readonly colorNode: N;
  private readonly bloomNode: N;
  private bloomOn = true;
  private gradeOn = false;
  private built = false;

  constructor(private readonly renderer: GPU.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, strength: number, radius: number, threshold: number) {
    this.post = new GPU.PostProcessing(renderer);
    this.post.outputColorTransform = false;
    const scenePass = TSL.pass(scene, camera);
    this.colorNode = scenePass.getTextureNode('output');
    this.bloomNode = bloom(this.colorNode, strength, radius, threshold);
  }

  setBloom(enabled: boolean, strength: number, radius: number, threshold: number): void {
    this.bloomNode.strength.value = strength;
    this.bloomNode.radius.value = radius;
    this.bloomNode.threshold.value = threshold;
    if (enabled !== this.bloomOn) {
      this.bloomOn = enabled;
      this.built = false;
    }
  }

  setBloomEnabled(enabled: boolean): void {
    if (enabled !== this.bloomOn) {
      this.bloomOn = enabled;
      this.built = false;
    }
  }

  setGrade(enabled: boolean): void {
    if (enabled !== this.gradeOn) {
      this.gradeOn = enabled;
      this.built = false;
    }
  }

  get bloomEnabled(): boolean {
    return this.bloomOn;
  }

  private build(): void {
    let out: N = this.colorNode;
    if (this.bloomOn) out = out.add(this.bloomNode);
    // ACES + exposure + sRGB (OutputPass), then the grade on sRGB values (as in the WebGL composer)
    out = TSL.renderOutput(out);
    if (this.gradeOn) {
      const u = GtaGradeShader.uniforms;
      out = gradeNode(out, {
        uContrast: TSL.uniform(u.uContrast.value),
        uSaturation: TSL.uniform(u.uSaturation.value),
        uLift: TSL.uniform(u.uLift.value),
        uGain: TSL.uniform(u.uGain.value),
        uVignette: TSL.uniform(u.uVignette.value),
      } as never);
    }
    this.post.outputNode = out;
    this.post.needsUpdate = true;
    this.built = true;
  }

  render(): void {
    if (!this.built) this.build();
    this.post.render();
  }

  dispose(): void {
    this.bloomNode.dispose?.();
  }
}

export function createGpuSkyMaterial(kind: 'sunset' | 'daylight', uniforms: SkyUniforms, depthWrite = false): THREE.Material {
  return createSkyNodeMaterial(kind, uniforms, depthWrite) as unknown as THREE.Material;
}

/** PMREM environment from the sky dome (WebGPU PMREMGenerator) */
export function bakeGpuEnvironment(renderer: GPU.WebGPURenderer, kind: 'sunset' | 'daylight', sunDirection: THREE.Vector3): THREE.RenderTarget {
  const pmrem = new GPU.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSkyGeo = new THREE.SphereGeometry(50, 24, 16);
  const envSkyMat = createGpuSkyMaterial(kind, { uSunDir: { value: sunDirection.clone() }, uTime: { value: 0 } }, true);
  envScene.add(new THREE.Mesh(envSkyGeo, envSkyMat));
  const rt = pmrem.fromScene(envScene as never, 0.03) as unknown as THREE.RenderTarget;
  envSkyGeo.dispose();
  envSkyMat.dispose();
  pmrem.dispose();
  return rt;
}

/**
 * LensflareMesh variant of gtaLook.createSunFlare. LensflareMesh sizes itself from renderer.getViewport()
 * times window.devicePixelRatio; inside the post pass (render target, dynamic resolution) that is the
 * wrong size, so the viewport it sees is the one of the target actually rendered into.
 */
export function createGpuSunFlare(elements: Array<[THREE.Texture, number, number, THREE.Color]>): THREE.Object3D {
  const flare = new LensflareMesh();
  for (const [tex, size, dist, color] of elements) flare.addElement(new LensflareElement(tex, size, dist, color));
  flare.frustumCulled = false;
  const original = flare.onBeforeRender;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  flare.onBeforeRender = (renderer: any, scene: any, camera: any, geometry: any, material: any, group: any) => {
    if (!camera?.matrixWorldInverse) return; // compileAsync calls it without a camera
    const rt = renderer.getRenderTarget();
    const dpr = window.devicePixelRatio;
    const proto = Object.getPrototypeOf(renderer);
    renderer.getViewport = (v: THREE.Vector4) =>
      rt ? v.set(0, 0, rt.width / dpr, rt.height / dpr) : proto.getViewport.call(renderer, v).multiplyScalar(renderer.getPixelRatio() / dpr);
    try {
      original.call(flare, renderer, scene, camera, geometry, material, group);
    } finally {
      delete renderer.getViewport;
    }
  };
  return flare;
}
