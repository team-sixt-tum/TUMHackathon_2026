/**
 * Central feature flags for SIXT City.
 *
 * `ONLY_MCP_AVAILABLE_MODELS`:
 * - `true`:  Only vehicles from VEHICLE_REGISTRY that are actually available at one or more
 *            SIXT pickup points in the chosen city for the selected rental dates (according to
 *            the SIXT MCP server) are shown in the car park — each at its best live MCP price.
 * - `false`: All 17 fleet vehicles are shown in the car park. Vehicles available at any pickup
 *            point in the city get their best live MCP offer; vehicles without an exact live
 *            MCP offer receive an estimated price dynamically computed from the city's live
 *            MCP offers (currency, demand level, category peers, rental duration).
 *
 * Configuration precedence (highest first):
 *   1. Runtime override via `setOnlyMcpAvailableModels(...)` (e.g. Loading Screen Settings, F3 debug toggle, or console)
 *   2. URL query parameter: `?onlyMcpModels=true|false` (or `1|0`)
 *   3. Vite environment variable: `VITE_ONLY_MCP_AVAILABLE_MODELS=true|false` (in `.env`)
 *   4. Default constant `ONLY_MCP_AVAILABLE_MODELS_DEFAULT` below
 */
export const ONLY_MCP_AVAILABLE_MODELS_DEFAULT = true;

const STORAGE_KEY = 'sixtcity.onlyMcpModels';

function parseBooleanFlag(raw: string | boolean | null | undefined): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
  return null;
}

function readInitialOnlyMcpAvailableModels(): boolean {
  if (typeof window !== 'undefined') {
    const param = new URLSearchParams(window.location.search).get('onlyMcpModels');
    const fromUrl = parseBooleanFlag(param);
    if (fromUrl !== null) return fromUrl;

    try {
      const stored = parseBooleanFlag(window.localStorage.getItem(STORAGE_KEY));
      if (stored !== null) return stored;
    } catch {
      /* storage blocked */
    }
  }

  const envValue = (import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env
    ?.VITE_ONLY_MCP_AVAILABLE_MODELS;
  const fromEnv = parseBooleanFlag(envValue);
  if (fromEnv !== null) return fromEnv;

  return ONLY_MCP_AVAILABLE_MODELS_DEFAULT;
}

let onlyMcpAvailableModels = readInitialOnlyMcpAvailableModels();
const listeners = new Set<(onlyAvailable: boolean) => void>();

/** Active state of the MCP fleet availability filter feature variable */
export function isOnlyMcpAvailableModelsEnabled(): boolean {
  return onlyMcpAvailableModels;
}

/** Update the feature flag at runtime (persisted across city-switch reloads) */
export function setOnlyMcpAvailableModels(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
    }
  } catch {
    /* storage blocked */
  }
  if (onlyMcpAvailableModels === enabled) return;
  onlyMcpAvailableModels = enabled;
  for (const listener of listeners) {
    listener(onlyMcpAvailableModels);
  }
}

export function subscribeOnlyMcpAvailableModels(listener: (onlyAvailable: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
