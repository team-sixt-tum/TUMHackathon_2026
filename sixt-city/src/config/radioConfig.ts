import playlist from './radioPlaylist.json';

/**
 * SIXT FM radio. Songs are original tracks generated with Google Lyria
 * (tools/music/generate_tracks.py) into public/audio/sixt-fm/.
 * A missing file is skipped; with none at all the game runs without music.
 */
export interface RadioTrack {
  title: string;
  artist: string;
  /** Path relative to public/ */
  url: string;
}

/**
 * Fixed playlist order (= order in radioPlaylist.json): plays top to bottom, then
 * starts over. In the car R opens the radio wheel; on foot R toggles, N skips.
 */
export const RADIO_TRACKS: RadioTrack[] = playlist.tracks.map((t) => ({
  title: t.title,
  artist: t.artist,
  url: `/audio/sixt-fm/${t.file}`,
}));

/** Radio on when the game starts */
export const RADIO_ON_BY_DEFAULT = true;
/** Gain while driving (relative to master volume) */
export const RADIO_VOLUME_IN_CAR = 0.55;
/** Gain on foot: music keeps playing as quieter background */
export const RADIO_VOLUME_ON_FOOT = 0.2;
/** Lowpass cutoff (Hz) on foot / in chase view; cockpit stays unfiltered */
export const RADIO_CUTOFF_ON_FOOT = 2200;
export const RADIO_CUTOFF_CHASE = 6000;
