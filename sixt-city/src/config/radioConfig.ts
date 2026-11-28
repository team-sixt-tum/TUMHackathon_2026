/**
 * In-car radio. Tracks live in public/audio/ which is gitignored (licensed music
 * must not be committed). A missing file just means no music; the game runs normally.
 */
export interface RadioTrack {
  title: string;
  artist: string;
  /** Path relative to public/ */
  url: string;
}

export const RADIO_TRACKS: RadioTrack[] = [
  {
    title: 'Sexy Magic',
    artist: 'CA7RIEL & Paco Amoroso, PinkPantheress, Fred again..',
    url: '/audio/radio.mp3',
  },
];

/** Radio on when the game starts */
export const RADIO_ON_BY_DEFAULT = true;
/** Gain while driving (relative to master volume) */
export const RADIO_VOLUME_IN_CAR = 0.55;
/** Gain on foot: the parked car's radio heard from outside */
export const RADIO_VOLUME_ON_FOOT = 0.12;
/** Lowpass cutoff (Hz) on foot / in chase view; cockpit stays unfiltered */
export const RADIO_CUTOFF_ON_FOOT = 700;
export const RADIO_CUTOFF_CHASE = 6000;
