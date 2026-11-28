/**
 * Munich pedestrian NPCs configuration (mirrors src/police/policeConfig.ts).
 * One count controls how many pedestrians populate Munich, one seed controls spawns,
 * outfits and routes deterministically.
 *
 * URL overrides for testing: ?npcs=48&npcSeed=7&npcHeatmap=1
 */

import { detectMobileDevice } from '../mobile/isMobileDevice';

/** Total civilian NPCs strolling around Munich */
export const NPC_COUNT = 40;
/** Compact pedestrian crowd on mobile phones to keep skeletal skinning smooth */
export const MOBILE_NPC_COUNT = 16;
/** Deterministic seed for spawn locations, outfits and walking routes */
export const NPC_SEED = 2026;
/** Keep pedestrian routes safely inside the playable Altstadt box (m) */
export const NPC_EDGE_MARGIN = 65;

/** Natural human walking speeds (m/s) */
export const NPC_WALK_SPEED_MIN = 1.08;
export const NPC_WALK_SPEED_MAX = 1.48;

/** Share of NPCs that stroll side-by-side as pairs (friends / couples) */
export const NPC_PAIR_SHARE = 0.25;

export type NpcModelId = 'girl1' | 'girl2' | 'man1' | 'man2';

export interface NpcModelSpec {
  id: NpcModelId;
  url: string;
  baseHeight: number;
}

export const NPC_MODELS: readonly NpcModelSpec[] = [
  { id: 'girl1', url: '/models/npcs/npc-girl-1.glb', baseHeight: 1.70 },
  { id: 'girl2', url: '/models/npcs/npc-girl-2.glb', baseHeight: 1.72 },
  { id: 'man1', url: '/models/npcs/npc-man-1.glb', baseHeight: 1.82 },
  { id: 'man2', url: '/models/npcs/npc-man-2.glb', baseHeight: 1.80 },
];

export function npcSettings(): { count: number; seed: number; heatmap: boolean } {
  const q = new URLSearchParams(window.location.search);
  const count = Number(q.get('npcs'));
  const seed = Number(q.get('npcSeed'));
  const defaultCount = detectMobileDevice() ? MOBILE_NPC_COUNT : NPC_COUNT;
  return {
    count: Number.isFinite(count) && q.has('npcs') ? Math.max(0, Math.round(count)) : defaultCount,
    seed: Number.isFinite(seed) && q.has('npcSeed') ? Math.round(seed) : NPC_SEED,
    heatmap: q.get('npcHeatmap') === '1' || q.get('npcHeatmap') === 'true',
  };
}
