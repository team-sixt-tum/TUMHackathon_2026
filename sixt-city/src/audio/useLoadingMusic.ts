import { useEffect, useRef, useState } from 'react';
import { LOADING_MUSIC_FADE_MS, LOADING_MUSIC_URL, LOADING_MUSIC_VOLUME } from '../config/radioConfig';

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
  const [needsGesture, setNeedsGesture] = useState(false);

  useEffect(() => {
    const audio = new Audio(LOADING_MUSIC_URL);
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = LOADING_MUSIC_VOLUME;
    audioRef.current = audio;
    // debug / tests: inspect the loading theme from the browser console
    (window as unknown as Record<string, unknown>).__SIXT_LOADING_MUSIC__ = audio;

    const tryPlay = () => {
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
    window.addEventListener('pointerdown', onGesture);
    window.addEventListener('keydown', onGesture);
    audio.addEventListener('error', () => {
      removeGestureListeners();
      setNeedsGesture(false);
      console.info(`[loading music] ${LOADING_MUSIC_URL} not found, loading screen stays silent`);
    });
    tryPlay();

    return () => {
      removeGestureListeners();
      if (fadeTimerRef.current !== null) window.clearInterval(fadeTimerRef.current);
      audio.pause();
      audio.removeAttribute('src');
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!fadingOut || !audio) return;
    const steps = 20;
    const stepMs = LOADING_MUSIC_FADE_MS / steps;
    const startVolume = audio.volume;
    let step = 0;
    fadeTimerRef.current = window.setInterval(() => {
      step++;
      audio.volume = Math.max(0, startVolume * (1 - step / steps));
      if (step >= steps) {
        if (fadeTimerRef.current !== null) window.clearInterval(fadeTimerRef.current);
        fadeTimerRef.current = null;
        audio.pause();
      }
    }, stepMs);
  }, [fadingOut]);

  return needsGesture;
}
