import { GraphicsQuality } from '../types/game';

export interface GraphicsPresetConfig {
  label: string;
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  bloomEnabled: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  antialias: boolean;
  fogNear: number;
  fogFar: number;
}

export const GRAPHICS_PRESETS: Record<GraphicsQuality, GraphicsPresetConfig> = {
  low: {
    label: 'Low',
    maxPixelRatio: 1.0,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    bloomEnabled: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1.0,
    antialias: false,
    fogNear: 120,
    fogFar: 330,
  },
  medium: {
    label: 'Medium',
    maxPixelRatio: 1.25,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    bloomEnabled: true,
    bloomStrength: 0.28,
    bloomRadius: 0.48,
    bloomThreshold: 0.8,
    antialias: false,
    fogNear: 145,
    fogFar: 390,
  },
  high: {
    label: 'High',
    maxPixelRatio: 1.5,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    bloomEnabled: true,
    bloomStrength: 0.36,
    bloomRadius: 0.56,
    bloomThreshold: 0.76,
    antialias: false,
    fogNear: 165,
    fogFar: 460,
  },
};
