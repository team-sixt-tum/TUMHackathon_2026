import React, { useCallback, useEffect, useState } from 'react';
import { Map as MapIcon, Play } from 'lucide-react';
import { useLoadingMusic } from '../audio/useLoadingMusic';
import { MAP_IDS, MAP_LABELS, MapId } from '../world/GameMap';

interface LoadingScreenProps {
  ready: boolean;
  mapId: MapId;
  /** 0..1 */
  progress: number;
  stage: string;
  onStart: () => void;
}

/** Switching maps reloads the page with ?map=… (the world is built once per page load) */
function switchMap(id: MapId): void {
  const url = new URL(window.location.href);
  url.searchParams.set('map', id);
  window.location.assign(url.toString());
}

interface LoadingSlide {
  id: string;
  image: string;
  lines: string[];
}

const SLIDES: LoadingSlide[] = [
  {
    id: 'odeonsplatz',
    image: '/loading/slide-01-odeonsplatz.jpg',
    lines: ['Traum zu glauben.'],
  },
  {
    id: 'marienplatz',
    image: '/loading/slide-02-marienplatz.jpg',
    lines: ['„Ich bin gleich da.“ sagen.', 'Und meinen.'],
  },
  {
    id: 'flughafen',
    image: '/loading/slide-03-flughafen.jpg',
    lines: ['Überflieger mit', 'Straßenzulassung.'],
  },
  {
    id: 'isar',
    image: '/loading/slide-04-isar.jpg',
    lines: ['Von 0 auf Isar', 'in 4,2 Sekunden.'],
  },
];

const SLIDE_DURATION_MS = 5600;

export const LoadingScreen: React.FC<LoadingScreenProps> = ({ ready, mapId, progress, onStart }) => {
  const [slideState, setSlideState] = useState<{ active: number; prev: number | null }>({
    active: 0,
    prev: null,
  });
  const [exiting, setExiting] = useState(false);
  // loading theme: only on this screen, fades out on PLAY. needsGesture = the browser
  // blocks sound until a click / key press, so we show a "press any key" prompt.
  const needsGesture = useLoadingMusic(exiting);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSlideState(({ active }) => ({
        prev: active,
        active: (active + 1) % SLIDES.length,
      }));
    }, SLIDE_DURATION_MS);
    return () => window.clearInterval(timer);
  }, []);

  const handlePlay = useCallback(() => {
    if (!ready || exiting) return;
    setExiting(true);
    window.setTimeout(() => {
      onStart();
    }, 300);
  }, [ready, exiting, onStart]);

  useEffect(() => {
    // while the sound prompt is up, the first key only starts the music
    if (!ready || needsGesture) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        handlePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ready, needsGesture, handlePlay]);

  return (
    <div className={`gta-loader-root ${exiting ? 'gta-loader-exit' : ''}`}>
      {/* Browser blocks sound until a gesture: GTA-style prompt; loading continues behind it */}
      {needsGesture && !exiting && (
        <div className="gta-press-any-key" role="button" aria-label="Press any key">
          <span>Press any key</span>
        </div>
      )}
      {/* Ambient color-matched backdrop while first image loads */}
      <div
        className="gta-ambient-bg"
        style={{ backgroundImage: `url(${SLIDES[slideState.active].image})` }}
        aria-hidden="true"
      />

      {/* Fullscreen high-res slides + crisp non-italic vector slogan overlay */}
      <div className="gta-stage">
        {SLIDES.map((slide, idx) => {
          const isActive = idx === slideState.active;
          const isPrev = idx === slideState.prev;
          return (
            <div
              key={slide.id}
              className={`gta-slide${isActive ? ' active' : ''}${isPrev ? ' prev' : ''}`}
              aria-hidden={!isActive}
            >
              <img
                src={slide.image}
                alt=""
                className="gta-slide-img"
                loading="eager"
                decoding="async"
                draggable={false}
              />
              <div className="gta-slide-slogan">
                {slide.lines.map((line, li) => (
                  <span key={li} className="gta-slogan-line">
                    {line}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Fixed GTA SIXT VI logo always locked at exact top-center across all slides */}
      <div className="gta-top-logo" aria-hidden="true">
        <img src="/loading/gta-sixt-logo.png" alt="GTA SIXT VI" draggable={false} />
      </div>

      {/* Map choice */}
      <div className="gta-map-switch" role="group" aria-label="Map">
        <MapIcon size={14} color="#ff5f00" />
        {MAP_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className={`splash-map-btn ${id === mapId ? 'active' : ''}`}
            onClick={() => id !== mapId && switchMap(id)}
          >
            {MAP_LABELS[id].name}
          </button>
        ))}
      </div>

      {/* Minimal loader when loading, SIXT orange PLAY button when ready */}
      <div className="gta-action-corner">
        {ready ? (
          <button
            type="button"
            className="gta-play-btn"
            onClick={handlePlay}
          >
            <Play size={20} fill="currentColor" />
            <span>BOOK MY CAR</span>
          </button>
        ) : (
          <div className="gta-minimal-loader" role="status" aria-label="Loading">
            <span
              className="gta-loader-fill"
              style={{ width: `${Math.max(4, Math.min(100, Math.round(progress * 100)))}%` }}
              aria-hidden="true"
            />
            <span className="gta-loader-content">
              <span className="gta-spinner-ring" />
              <span className="gta-loader-label">LOADING {Math.round(progress * 100)}%</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
