export interface StickerDefinition {
  id: string;
  title: string;
  tagline: string;
  /** Path relative to public/ */
  url: string;
  /** Natural width / height ratio of the cut-out PNG */
  aspect: number;
  /** Default longest side (m) when placed on a building wall */
  wallSize: number;
  /** Default longest side (m) when placed on a car panel */
  carSize: number;
  /** Default longest side (m) when placed interactively by the player */
  playerSize: number;
}

/**
 * All 15 SIXT stickers cut cleanly from the physical sticker sheet into public/stickers/.
 */
export const STICKER_CATALOG: StickerDefinition[] = [
  {
    id: 'sixt-loves-you',
    title: 'SIXT loves you',
    tagline: 'Orange Herz-Sticker',
    url: '/stickers/sixt-loves-you.png',
    aspect: 512 / 458,
    wallSize: 1.35,
    carSize: 0.42,
    playerSize: 0.92,
  },
  {
    id: 'good-vibes-only',
    title: 'GOOD VIBES ONLY',
    tagline: '3D Retro Lettering',
    url: '/stickers/good-vibes-only.png',
    aspect: 301 / 512,
    wallSize: 1.55,
    carSize: 0.44,
    playerSize: 1.05,
  },
  {
    id: 'sixt-bandaid',
    title: 'SIXT Pflaster',
    tagline: 'Erste Hilfe für Kratzer',
    url: '/stickers/sixt-bandaid.png',
    aspect: 512 / 221,
    wallSize: 1.55,
    carSize: 0.52,
    playerSize: 1.05,
  },
  {
    id: 'expect-better',
    title: 'EXPECT BETTER',
    tagline: 'Dashed Orange Badge',
    url: '/stickers/expect-better.png',
    aspect: 512 / 236,
    wallSize: 1.65,
    carSize: 0.52,
    playerSize: 1.1,
  },
  {
    id: 'no-bad-days',
    title: 'NO BAD DAYS',
    tagline: '3D Smiley Stack',
    url: '/stickers/no-bad-days.png',
    aspect: 351 / 512,
    wallSize: 1.6,
    carSize: 0.45,
    playerSize: 1.05,
  },
  {
    id: 'yes-you-can',
    title: 'YES, YOU CAN',
    tagline: 'Motivations-Schriftzug',
    url: '/stickers/yes-you-can.png',
    aspect: 512 / 196,
    wallSize: 1.75,
    carSize: 0.54,
    playerSize: 1.15,
  },
  {
    id: 'but-first-coffee',
    title: 'BUT FIRST COFFEE',
    tagline: 'Kaffee vor der Fahrt',
    url: '/stickers/but-first-coffee.png',
    aspect: 512 / 281,
    wallSize: 1.5,
    carSize: 0.46,
    playerSize: 1.0,
  },
  {
    id: 'sixt-coffee-cup',
    title: 'SIXT Coffee To-Go',
    tagline: 'Boxenstopp im Becher',
    url: '/stickers/sixt-coffee-cup.png',
    aspect: 394 / 512,
    wallSize: 1.4,
    carSize: 0.42,
    playerSize: 0.95,
  },
  {
    id: 'be-strong',
    title: 'BE STRONG',
    tagline: 'Classic Ribbon Banner',
    url: '/stickers/be-strong.png',
    aspect: 512 / 297,
    wallSize: 1.55,
    carSize: 0.48,
    playerSize: 1.05,
  },
  {
    id: 'on-the-road',
    title: 'On the road with SIXT',
    tagline: 'München Roadtrip',
    url: '/stickers/on-the-road.png',
    aspect: 512 / 301,
    wallSize: 1.55,
    carSize: 0.48,
    playerSize: 1.05,
  },
  {
    id: 'work',
    title: 'WORK',
    tagline: 'Sprechblase',
    url: '/stickers/work.png',
    aspect: 512 / 382,
    wallSize: 1.25,
    carSize: 0.38,
    playerSize: 0.85,
  },
  {
    id: 'lightbulb',
    title: 'Bright Idea',
    tagline: 'Hackathon Geistesblitz',
    url: '/stickers/lightbulb.png',
    aspect: 482 / 512,
    wallSize: 1.3,
    carSize: 0.4,
    playerSize: 0.9,
  },
  {
    id: 'bubble-heart',
    title: 'Heart Bubble',
    tagline: '3D Herz-Sprechblase',
    url: '/stickers/bubble-heart.png',
    aspect: 349 / 487,
    wallSize: 1.2,
    carSize: 0.36,
    playerSize: 0.82,
  },
  {
    id: 'bubble-xx',
    title: 'XX Bubble',
    tagline: '3D Street-Art Bubble',
    url: '/stickers/bubble-xx.png',
    aspect: 440 / 470,
    wallSize: 1.2,
    carSize: 0.36,
    playerSize: 0.82,
  },
  {
    id: 'bubble-laugh',
    title: 'Laugh Bubble',
    tagline: '3D Shout-Sprechblase',
    url: '/stickers/bubble-laugh.png',
    aspect: 423 / 512,
    wallSize: 1.25,
    carSize: 0.38,
    playerSize: 0.85,
  },
];

/** Compute [width, height] in meters from desired longest side and aspect ratio */
export function stickerDimensions(sticker: StickerDefinition, longestSide: number): [number, number] {
  if (sticker.aspect >= 1) {
    return [longestSide, longestSide / sticker.aspect];
  }
  return [longestSide * sticker.aspect, longestSide];
}
