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
  /** Cover image (square), path relative to public/ */
  cover: string;
}

/**
 * Fixed playlist order (= order in radioPlaylist.json): plays top to bottom, then
 * starts over. In the car R opens the radio wheel; on foot R toggles, N skips.
 */
export const RADIO_TRACKS: RadioTrack[] = playlist.tracks.map((t) => ({
  title: t.title,
  artist: t.artist,
  url: `/audio/sixt-fm/${t.file}`,
  cover: `/audio/sixt-fm/${t.cover}`,
}));

/** Radio wheel selection value for the "Radio off" slot (bottom centre of the wheel) */
export const RADIO_OFF = -1;
/** Radio wheel selection value for the "Call Cara" slot (after the last song): Enter / tap dials her */
export const RADIO_CARA = -2;

/**
 * Loading-screen theme (original track made with the Gemini app). Plays only while the
 * loading screen is shown, loops, and fades out when the player presses PLAY.
 */
export const LOADING_MUSIC_URL = '/audio/loading/loading-theme.mp3';
export const LOADING_MUSIC_VOLUME = 0.32;
/** Fade-out when leaving the loading screen (ms) — aligned with LoadingScreen's 300ms exit */
export const LOADING_MUSIC_FADE_MS = 280;

/** Radio on when the game starts */
export const RADIO_ON_BY_DEFAULT = true;
/** Gain while driving (relative to master volume) */
export const RADIO_VOLUME_IN_CAR = 0.55;
/** Gain on foot: music keeps playing as quieter background */
export const RADIO_VOLUME_ON_FOOT = 0.2;
/** Max radio base gain while a voice call is active (prevents jump when entering a car mid-call) */
export const RADIO_VOLUME_CALL_CAP = 0.34;
/** Lowpass cutoff (Hz) on foot / in chase view; cockpit stays unfiltered */
export const RADIO_CUTOFF_ON_FOOT = 2200;
export const RADIO_CUTOFF_CHASE = 6000;

/**
 * Voice-activated ducking multipliers & lowpass ceilings:
 * - ringing: phone chimes cut cleanly through SIXT FM
 * - call: steady dimmed & warm background bed while on a voice call
 * - speaking: deeply dimmed whenever an in-game voice or player mic is active
 */
export const MUSIC_DUCK_RINGING = 0.28;
export const MUSIC_DUCK_CALL = 0.1;
export const MUSIC_DUCK_SPEAKING = 0.055;

export const RADIO_CUTOFF_RINGING = 2400;
export const RADIO_CUTOFF_CALL = 1100;
export const RADIO_CUTOFF_SPEAKING = 850;

export const SFX_DUCK_RINGING = 0.65;
export const SFX_DUCK_CALL = 0.3;
export const SFX_DUCK_SPEAKING = 0.22;
