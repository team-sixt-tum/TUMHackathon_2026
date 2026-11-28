import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Settings } from 'lucide-react';
import { useLoadingMusic } from '../audio/useLoadingMusic';
import { getSelectedMapId, MapId } from '../world/GameMap';

interface LoadingScreenProps {
  ready: boolean;
  /** 0..1 */
  progress: number;
  stage: string;
  onlyMcpAvailable: boolean;
  onChangeOnlyMcpAvailable: (onlyMcp: boolean) => void;
  onStart: () => void;
}

interface LoadingSlide {
  id: string;
  image: string;
  lines: string[];
}

const SLIDES: LoadingSlide[] = [
  {
    id: 'flughafen',
    image: '/loading/slide-03-flughafen.webp',
    lines: ['Überflieger mit', 'Straßenzulassung.'],
  },
  {
    id: 'isar',
    image: '/loading/slide-04-isar.webp',
    lines: [], // filled per city (its river or sea), see slideLines()
  },
  {
    id: 'odeonsplatz',
    image: '/loading/slide-01-odeonsplatz.webp',
    lines: ['Traum zu glauben.'],
  },
  {
    id: 'marienplatz',
    image: '/loading/slide-02-marienplatz.webp',
    lines: ['„Ich bin gleich da.“ sagen.', 'Und meinen.'],
  },
];

const SLIDE_DURATION_MS = 5600;

/** The water of each city, for the "0 to ..." slide */
const CITY_WATER: Record<MapId, string> = {
  munich: 'Isar',
  berlin: 'Spree',
  paris: 'Seine',
  barcelona: 'Mittelmeer',
  rome: 'Tiber',
  amsterdam: 'Amstel',
  newyork: 'Hudson',
  hamburg: 'Alster',
  frankfurt: 'Main',
  mallorca: 'Mittelmeer',
};

function slideLines(slide: LoadingSlide): string[] {
  if (slide.id !== 'isar') return slide.lines;
  const water = CITY_WATER[getSelectedMapId()] ?? 'Isar';
  return [`Von 0 auf ${water}`, 'in 4,2 Sekunden.'];
}

export const LoadingScreen: React.FC<LoadingScreenProps> = ({
  ready,
  progress,
  onlyMcpAvailable,
  onChangeOnlyMcpAvailable,
  onStart,
}) => {
  const [slideState, setSlideState] = useState<{ active: number; prev: number | null }>({
    active: 0,
    prev: null,
  });
  const [exiting, setExiting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsWrapRef = useRef<HTMLDivElement | null>(null);
  // Inverted polarity: "Additional cars" ON = show all 17 cars (onlyMcpAvailable = false)
  const additionalCars = !onlyMcpAvailable;
  const setAdditionalCars = useCallback(
    (enabled: boolean) => onChangeOnlyMcpAvailable(!enabled),
    [onChangeOnlyMcpAvailable]
  );
  // loading theme: only on this screen, fades out on PLAY
  useLoadingMusic(exiting);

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
    if (!settingsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!settingsWrapRef.current?.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [settingsOpen]);

  useEffect(() => {
    if (!ready) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsOpen) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('.gta-settings-wrap')) return;
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        handlePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ready, settingsOpen, handlePlay]);

  return (
    <div className={`gta-loader-root ${exiting ? 'gta-loader-exit' : ''}`}>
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
          const isNext = idx === (slideState.active + 1) % SLIDES.length;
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
                loading={isActive || isNext ? 'eager' : 'lazy'}
                {...({ fetchpriority: idx === 0 ? 'high' : 'low' } as Record<string, string>)}
                decoding="async"
                draggable={false}
              />
              <div className="gta-slide-slogan">
                {slideLines(slide).map((line, li) => (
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
        <img src="/loading/gta-sixt-logo.webp" alt="GTA SIXT VI" draggable={false} />
      </div>

      {/* Minimalist Settings button in top-left corner */}
      <div ref={settingsWrapRef} className="gta-settings-wrap">
        <button
          type="button"
          className={`gta-settings-btn ${settingsOpen ? 'open' : ''}`}
          aria-label="Settings"
          title="Settings"
          aria-expanded={settingsOpen}
          aria-haspopup="dialog"
          onClick={() => setSettingsOpen((v) => !v)}
        >
          <Settings size={17} />
        </button>

        {settingsOpen && (
          <div className="gta-settings-popover" role="dialog" aria-label="Settings">
            <div className="gta-settings-row">
              <span className="gta-settings-label">Additional cars</span>
              <div className="gta-switch-group">
                <button
                  type="button"
                  className={`gta-switch-text ${!additionalCars ? 'active' : ''}`}
                  onClick={() => setAdditionalCars(false)}
                >
                  off
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={additionalCars}
                  aria-label="Additional cars"
                  className={`gta-rect-box ${additionalCars ? 'on' : 'off'}`}
                  onClick={() => setAdditionalCars(!additionalCars)}
                >
                  <span className="gta-rect-knob" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`gta-switch-text ${additionalCars ? 'active' : ''}`}
                  onClick={() => setAdditionalCars(true)}
                >
                  on
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Minimal loader when loading, neon purple PLAY button when ready */}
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
          (() => {
            const pct = Math.min(99, Math.floor(Math.max(0, progress) * 100));
            return (
              <div className="gta-minimal-loader" role="status" aria-label="Loading">
                <span
                  className="gta-loader-fill"
                  style={{ width: `${Math.max(4, pct)}%` }}
                  aria-hidden="true"
                />
                <span className="gta-loader-content">
                  <span className="gta-spinner-ring" />
                  <span className="gta-loader-label">LOADING {pct}%</span>
                </span>
              </div>
            );
          })()
        )}
      </div>
    </div>
  );
};
