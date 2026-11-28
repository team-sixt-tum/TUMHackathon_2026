import type { MapId } from '../world/GameMap';
import type { McpStation } from '../types/mcp';

/**
 * The cities the player can pick on the opening call.
 *
 * This list is the single source for: the destinations on the Autobahn gantry in the intro
 * location, the CITY choices on the phone, what the voice agent offers, and which place the
 * SIXT MCP is searched for stations. Adding a city = adding one entry here.
 */
export interface CityConfig {
  id: string;
  /** English name: shown on the phone, spoken by the caller */
  name: string;
  /** Local name as printed on the motorway sign */
  signName: string;
  /** Other spellings the player may say or type */
  aliases: string[];
  /** SIXT MCP SuggestLocations queries, merged in this order */
  mcpQueries: string[];
  /** Road distance printed on the gantry sign (set dressing) */
  km: number;
  /**
   * The playable world for this city. null = its map is not in the code base yet: the trip,
   * stations and prices are still that city's, the world falls back to DEFAULT_CITY_ID's map.
   */
  mapId: MapId | null;
  /** Shown when the MCP station search cannot be reached */
  fallbackStations: McpStation[];
}

export const CITIES: CityConfig[] = [
  {
    id: 'munich',
    name: 'Munich',
    signName: 'München',
    aliases: ['münchen', 'muenchen', 'munchen', 'monaco'],
    mcpQueries: ['Munich', 'Munich City'],
    km: 12,
    mapId: 'munich',
    fallbackStations: [{ locationId: 'BRANCH:11', title: 'Munich Airport', type: 'airport' }],
  },
  {
    id: 'berlin',
    name: 'Berlin',
    signName: 'Berlin',
    aliases: [],
    mcpQueries: ['Berlin'],
    km: 585,
    mapId: 'berlin',
    fallbackStations: [{ locationId: 'BRANCH:8', title: 'Berlin Brandenburg Airport', type: 'airport' }],
  },
  {
    id: 'hamburg',
    name: 'Hamburg',
    signName: 'Hamburg',
    aliases: [],
    mcpQueries: ['Hamburg'],
    km: 775,
    mapId: 'hamburg',
    fallbackStations: [{ locationId: 'BRANCH:22', title: 'Hamburg Airport', type: 'airport' }],
  },
  {
    id: 'frankfurt',
    name: 'Frankfurt',
    signName: 'Frankfurt',
    aliases: ['frankfurt am main', 'frankfurt/main'],
    mcpQueries: ['Frankfurt'],
    km: 392,
    mapId: 'frankfurt',
    fallbackStations: [{ locationId: 'BRANCH:110', title: 'Frankfurt Airport', type: 'airport' }],
  },
  {
    id: 'cologne',
    name: 'Cologne',
    signName: 'Köln',
    aliases: ['köln', 'koeln', 'koln'],
    mcpQueries: ['Cologne'],
    km: 575,
    mapId: null,
    fallbackStations: [{ locationId: 'BRANCH:17', title: 'Cologne/Bonn Airport', type: 'airport' }],
  },
  {
    id: 'paris',
    name: 'Paris',
    signName: 'Paris',
    aliases: [],
    mcpQueries: ['Paris'],
    km: 850,
    mapId: 'paris',
    fallbackStations: [{ locationId: 'BRANCH:4', title: 'Paris Charles de Gaulle Airport', type: 'airport' }],
  },
  {
    id: 'barcelona',
    name: 'Barcelona',
    signName: 'Barcelona',
    aliases: ['barca', 'barna'],
    mcpQueries: ['Barcelona'],
    km: 1350,
    mapId: 'barcelona',
    fallbackStations: [{ locationId: 'BRANCH:5', title: 'Barcelona Airport', type: 'airport' }],
  },
  {
    id: 'rome',
    name: 'Rome',
    signName: 'Roma',
    aliases: ['roma', 'rom'],
    mcpQueries: ['Rome'],
    km: 1100,
    mapId: 'rome',
    fallbackStations: [{ locationId: 'BRANCH:6', title: 'Rome Fiumicino Airport', type: 'airport' }],
  },
  {
    id: 'amsterdam',
    name: 'Amsterdam',
    signName: 'Amsterdam',
    aliases: [],
    mcpQueries: ['Amsterdam'],
    km: 820,
    mapId: 'amsterdam',
    fallbackStations: [{ locationId: 'BRANCH:7', title: 'Amsterdam Schiphol Airport', type: 'airport' }],
  },
  {
    id: 'newyork',
    name: 'New York',
    signName: 'New York',
    aliases: ['nyc', 'new york city', 'ny'],
    mcpQueries: ['New York'],
    km: 6500,
    mapId: 'newyork',
    fallbackStations: [{ locationId: 'BRANCH:9', title: 'New York JFK Airport', type: 'airport' }],
  },
  {
    id: 'palma',
    name: 'Mallorca',
    signName: 'Mallorca',
    aliases: ['palma', 'palma de mallorca', 'majorca', 'pmi'],
    mcpQueries: ['Palma de Mallorca', 'Mallorca'],
    km: 1650,
    mapId: 'mallorca',
    fallbackStations: [{ locationId: 'BRANCH:3', title: 'Palma de Mallorca Airport', type: 'airport' }],
  },
];

export const DEFAULT_CITY_ID = 'munich';

export function getCity(id: string | null | undefined): CityConfig | null {
  return (id && CITIES.find((c) => c.id === id)) || null;
}

export function getDefaultCity(): CityConfig {
  return getCity(DEFAULT_CITY_ID) ?? CITIES[0];
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** "münchen", "Munich city", "KÖLN", "berlin" -> the matching city, or null */
export function findCity(spoken: string): CityConfig | null {
  const q = fold(spoken);
  if (!q) return null;
  const names = (c: CityConfig) => [c.id, c.name, c.signName, ...c.aliases].map(fold);
  return (
    CITIES.find((c) => names(c).includes(q)) ??
    CITIES.find((c) => names(c).some((n) => q.startsWith(`${n} `) || q.endsWith(` ${n}`) || q.includes(` ${n} `))) ??
    null
  );
}

/** Which of the cities a station title belongs to ("Berlin Tempelhof" -> Berlin) */
export function cityOfStationTitle(title: string): CityConfig | null {
  const t = ` ${fold(title)} `;
  return CITIES.find((c) => [c.name, c.signName, ...c.aliases].some((n) => t.includes(` ${fold(n)} `))) ?? null;
}

/** Tidy the raw MCP branch titles: "Berlin Brandenb AP (fr.2018)" -> "Berlin Brandenburg Airport" */
export function cleanStationTitle(title: string): string {
  return title
    .replace(/\s*\((?:fr\.|from)[^)]*\)/gi, '')
    .replace(/\bBrandenb\b\.?/i, 'Brandenburg')
    .replace(/\bAP\b/g, 'Airport')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** "Munich Airport" -> "Airport" on a chip that already sits under its city */
export function stationShortTitle(rawTitle: string, city: CityConfig | null): string {
  const title = cleanStationTitle(rawTitle);
  if (!city) return title;
  const names = [city.name, city.signName, ...city.aliases].sort((a, b) => b.length - a.length);
  for (const n of names) {
    const re = new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:/Main)?\\s+`, 'i');
    if (re.test(title)) {
      const rest = title.replace(re, '').trim();
      if (rest) return rest;
    }
  }
  return title;
}
