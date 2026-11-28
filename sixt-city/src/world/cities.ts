import type { MapId } from './GameMap';
import type { CityConfig } from './munich/cityConfig';
import { MUNICH_CONFIG } from './munich/munichConfig';
import { BERLIN_CONFIG } from './berlin/berlinConfig';
import { PARIS_CONFIG } from './paris/parisConfig';
import { BARCELONA_CONFIG } from './barcelona/barcelonaConfig';
import { ROME_CONFIG } from './rome/romeConfig';
import { AMSTERDAM_CONFIG } from './amsterdam/amsterdamConfig';
import { NEWYORK_CONFIG } from './newyork/newyorkConfig';
import { HAMBURG_CONFIG } from './hamburg/hamburgConfig';
import { FRANKFURT_CONFIG } from './frankfurt/frankfurtConfig';

/** OSM city maps the game can load (all built by the same city builder) */
export const CITY_CONFIGS: Partial<Record<MapId, CityConfig>> = {
  munich: MUNICH_CONFIG,
  berlin: BERLIN_CONFIG,
  paris: PARIS_CONFIG,
  barcelona: BARCELONA_CONFIG,
  rome: ROME_CONFIG,
  amsterdam: AMSTERDAM_CONFIG,
  newyork: NEWYORK_CONFIG,
  hamburg: HAMBURG_CONFIG,
  frankfurt: FRANKFURT_CONFIG,
};
