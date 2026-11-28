/**
 * In-car radio. Tracks live in public/audio/ (licensed for this project).
 * A missing file just means no music; the game runs normally.
 */
export interface RadioTrack {
  title: string;
  artist: string;
  /** Path relative to public/ */
  url: string;
}

/**
 * Fixed playlist order: plays top to bottom, then starts over.
 * N skips to the next entry, R turns the radio on / off.
 */
export const RADIO_TRACKS: RadioTrack[] = [
  {
    title: 'Sexy Magic',
    artist: 'CA7RIEL & Paco Amoroso, PinkPantheress, Fred again..',
    url: '/audio/radio.mp3',
  },
  {
    title: 'Turn On The Lights again..',
    artist: 'Fred again.. x Swedish House Mafia feat. Future',
    url: '/audio/radio2.mp3',
  },
];

/** Radio on when the game starts */
export const RADIO_ON_BY_DEFAULT = true;
/** Gain while driving (relative to master volume) */
export const RADIO_VOLUME_IN_CAR = 0.55;
/** Gain on foot: music keeps playing as quieter background */
export const RADIO_VOLUME_ON_FOOT = 0.2;
/** Lowpass cutoff (Hz) on foot / in chase view; cockpit stays unfiltered */
export const RADIO_CUTOFF_ON_FOOT = 2200;
export const RADIO_CUTOFF_CHASE = 6000;
