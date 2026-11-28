// `three` for this app (see vite.config.ts): one copy of three's core shared by WebGLRenderer and
// WebGPURenderer. The WebGPU entry (core + node materials + TSL) plus the WebGL-only exports of
// src/Three.js. PMREMGenerator stays the WebGL one under `three`; the node version is `three/webgpu`.
export * from 'three/src/Three.WebGPU.js';
export { WebGLRenderer } from 'three/src/renderers/WebGLRenderer.js';
export { ShaderLib } from 'three/src/renderers/shaders/ShaderLib.js';
export { UniformsLib } from 'three/src/renderers/shaders/UniformsLib.js';
export { UniformsUtils } from 'three/src/renderers/shaders/UniformsUtils.js';
export { ShaderChunk } from 'three/src/renderers/shaders/ShaderChunk.js';
export { TextureUtils } from 'three/src/extras/TextureUtils.js';
export { PMREMGenerator } from 'three/src/extras/PMREMGenerator.js';
export { WebGLUtils } from 'three/src/renderers/webgl/WebGLUtils.js';
