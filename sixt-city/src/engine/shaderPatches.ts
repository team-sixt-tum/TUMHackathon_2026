import * as THREE from 'three';

/**
 * Pooled point lights (fire / explosion lights, the cabin light) stay in the scene at intensity 0
 * so switching one on never recompiles a shader. But three.js still evaluates the full lighting
 * model for every point light on every lit pixel, dark or not (~2.5 ms GPU per frame at 2x DPR
 * with five dormant lights). Skip a point light whose colour is zero (dormant) or that does not
 * reach the pixel: its contribution is exactly zero, so the image is unchanged. The condition
 * depends on a uniform first, so dormant lights cost one branch that every pixel takes alike.
 */
export function patchDormantPointLights(): void {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const from = /(\t\tpointLight = pointLights\[ i \];\n)([\s\S]*?)(\t\tRE_Direct\( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight \);\n)/;
  if (chunk.includes('SIXT_DORMANT_POINT_LIGHTS')) return;
  if (!from.test(chunk)) {
    console.warn('[shaderPatches] point light loop not found, dormant lights are not skipped');
    return;
  }
  THREE.ShaderChunk.lights_fragment_begin = chunk.replace(
    from,
    (_m, head: string, body: string, re: string) =>
      `${head}\t\t// SIXT_DORMANT_POINT_LIGHTS\n\t\tif ( pointLight.color != vec3( 0.0 ) ) {\n${body}\t\tif ( directLight.visible ) ${re.trimStart()}\t\t}\n`
  );
}
