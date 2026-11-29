import { useEffect, useRef, useState } from 'react';
import {
  LOADING_MUSIC_FADE_MS,
  LOADING_MUSIC_URL,
  LOADING_MUSIC_VOLUME,
  MUSIC_DUCK_CALL,
  MUSIC_DUCK_RINGING,
  MUSIC_DUCK_SPEAKING,
} from '../config/radioConfig';
import { voiceDucking, VoiceDuckLevel } from './voiceDucking';
import { volumeSettings } from './volumeSettings';

function duckMultiplier(level: VoiceDuckLevel): number {
  if (level === 'speaking') return MUSIC_DUCK_SPEAKING;
  if (level === 'call') return MUSIC_DUCK_CALL;
  if (level === 'ringing') return MUSIC_DUCK_RINGING;
  return 1;
}

/**
 * Loops the loading-screen theme while the calling component is mounted and
 * `fadingOut` is false. Browsers like Chrome block sound until the first user gesture,
 * so if the immediate play() is refused it starts on the first click / key press instead.
 * When `fadingOut` turns true (PLAY pressed) or the component unmounts, it fades out
 * and stops, so the theme never plays in the game itself.
 *
 * Returns true while the browser is blocking the sound and waiting for that gesture,
 * so the loading screen can show a "press any key" prompt.
 */
export function useLoadingMusic(fadingOut: boolean): boolean {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const fadingRef = useRef(false);
  const fadeFactorRef = useRef(1);
  const removeGestureRef = useRef<(() => void) | null>(null);
  const [needsGesture, setNeedsGesture] = useState(false);

  const applyVolume = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = Math.max(
      0,
      Math.min(1, LOADING_MUSIC_VOLUME *
          volumeSettings.get().music *
          fadeFactorRef.current *
          duckMultiplier(voiceDucking.getLevel()))
    );
  };

  useEffect(() => {
    const audio = new Audio(LOADING_MUSIC_URL);
    audio.loop = true;
    audio.preload = 'auto';
    audioRef.current = audio;
    fadeFactorRef.current = 1;
    fadingRef.current = false;
    applyVolume();
    // debug / tests: inspect the loading theme from the browser console
    (window as unknown as Record<string, unknown>).__SIXT_LOADING_MUSIC__ = audio;

    const tryPlay = () => {
      if (fadingRef.current) return;
      audio
        .play()
        .then(() => {
          removeGestureListeners();
          setNeedsGesture(false);
        })
        .catch((err: unknown) => {
          // NotAllowedError = autoplay blocked until the user clicks or presses a key
          if (err instanceof DOMException && err.name === 'NotAllowedError') setNeedsGesture(true);
        });
    };
    const onGesture = () => tryPlay();
    function removeGestureListeners() {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    }
    removeGestureRef.current = removeGestureListeners;
    window.addEventListener('pointerdown', onGesture);
    window.addEventListener('keydown', onGesture);
    audio.addEventListener('error', () => {
      removeGestureListeners();
      setNeedsGesture(false);
      console.info(`[loading music] ${LOADING_MUSIC_URL} not found, loading screen stays silent`);
    });
    const unsubscribeDuck = voiceDucking.subscribe(() => applyVolume());
    const unsubscribeVolume = volumeSettings.subscribe(() => applyVolume());
    tryPlay();

    return () => {
      unsubscribeDuck();
      unsubscribeVolume();
      removeGestureListeners();
      removeGestureRef.current = null;
      if (fadeTimerRef.current !== null) window.clearInterval(fadeTimerRef.current);
      audio.pause();
      audio.removeAttribute('src');
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!fadingOut || !audio) return;
    fadingRef.current = true;
    removeGestureRef.current?.();
    if (audio.paused) return;
    const steps = 16;
    const stepMs = LOADING_MUSIC_FADE_MS / steps;
    const startFactor = fadeFactorRef.current;
    let step = 0;
    fadeTimerRef.current = window.setInterval(() => {
      step++;
      fadeFactorRef.current = Math.max(0, startFactor * (1 - step / steps));
      applyVolume();
      if (step >= steps) {
        if (fadeTimerRef.current !== null) window.clearInterval(fadeTimerRef.current);
        fadeTimerRef.current = null;
        audio.pause();
      }
    }, stepMs);
  }, [fadingOut]);

  return needsGesture;
}
