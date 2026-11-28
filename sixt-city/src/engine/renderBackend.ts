/**
 * Which three.js renderer drives the game.
 *  default      WebGLRenderer
 *  ?webgpu      WebGPURenderer (WebGPU backend, falls back to its WebGL2 backend without navigator.gpu)
 *  ?webgpu=gl   WebGPURenderer forced onto its WebGL2 backend (node materials on WebGL2)
 */
const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();

export const USE_WEBGPU = params.has('webgpu');
export const WEBGPU_FORCE_WEBGL = params.get('webgpu') === 'gl';
