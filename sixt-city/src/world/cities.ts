import type { MapId } from './GameMap';
import type { CityConfig } from './munich/cityConfig';
import { MUNICH_CONFIG } from './munich/munichConfig';
import { BERLIN_CONFIG } from './berlin/berlinConfig';
import { PARIS_CONFIG } from './paris/parisConfig';

/** OSM city maps the game can load (all built by the same city builder) */
export const CITY_CONFIGS: Partial<Record<MapId, CityConfig>> = {
  munich: MUNICH_CONFIG,
  berlin: BERLIN_CONFIG,
  paris: PARIS_CONFIG,
};
