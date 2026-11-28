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
}

const SLIDES: LoadingSlide[] = [
  { id: 'leopoldstrasse', image: '/loading/slide-01-leopoldstrasse.jpg' },
  { id: 'marienplatz', image: '/loading/slide-02-marienplatz.jpg' },
  { id: 'flughafen', image: '/loading/slide-03-flughafen.jpg' },
  { id: 'isar', image: '/loading/slide-04-isar.jpg' },
];

const SLIDE_DURATION_MS = 5000;

export const LoadingScreen: React.FC<LoadingScreenProps> = ({ ready, mapId, progress, stage, onStart }) => {
  const [activeSlide, setActiveSlide] = useState(0);
  const [exiting, setExiting] = useState(false);
  // loading theme: only on this screen, fades out on PLAY. needsGesture = the browser
  // blocks sound until a click / key press, so we show a "press any key" prompt.
  const needsGesture = useLoadingMusic(exiting);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SLIDES.length);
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
        <div className="gta-press-any-key" role="button" aria-label="Drücke eine beliebige Taste">
          <span>Drücke eine beliebige Taste</span>
        </div>
      )}
      {/* Ambient color-matched backdrop for non-16:9 viewports */}
      <div
        className="gta-ambient-bg"
        style={{ backgroundImage: `url(${SLIDES[activeSlide].image})` }}
        aria-hidden="true"
      />

      {/* Responsive fullscreen slides: object-fit contain ensures 100% of image & text is always visible */}
      <div className="gta-stage">
        {SLIDES.map((slide, idx) => {
          const isActive = idx === activeSlide;
          return (
            <div
              key={slide.id}
              className={`gta-slide ${isActive ? 'active' : ''}`}
              aria-hidden={!isActive}
            >
              <img
                src={slide.image}
                alt=""
                className="gta-slide-img"
                draggable={false}
              />
            </div>
          );
        })}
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
            <span>PLAY</span>
          </button>
        ) : (
          <div className="gta-loader-stack">
            <div className="gta-minimal-loader" role="status" aria-label="Loading">
              <span className="gta-spinner-ring" />
              <span className="gta-loader-label">LOADING {Math.round(progress * 100)}%</span>
            </div>
            <div className="splash-progress-bar gta-progress">
              <i style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <span className="gta-loader-stage">{stage}</span>
          </div>
        )}
      </div>
    </div>
  );
};
