import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Settings } from 'lucide-react';
import { useLoadingMusic } from '../audio/useLoadingMusic';
import { VolumeChannel, volumeSettings } from '../audio/volumeSettings';
import { demoMode } from '../config/demoMode';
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

const VOLUME_SLIDERS: Array<{ channel: VolumeChannel; label: string }> = [
  { channel: 'music', label: 'Music' },
  { channel: 'voice', label: 'AI voices' },
  { channel: 'sfx', label: 'Sound effects' },
];

/** off / switch / on row, same look as "Additional cars" */
const SettingsSwitch: React.FC<{ label: string; value: boolean; onChange: (on: boolean) => void }> = ({
  label,
  value,
  onChange,
}) => (
  <div className="gta-settings-row">
    <span className="gta-settings-label">{label}</span>
    <div className="gta-switch-group">
      <button type="button" className={`gta-switch-text ${!value ? 'active' : ''}`} onClick={() => onChange(false)}>
        off
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-label={label}
        className={`gta-rect-box ${value ? 'on' : 'off'}`}
        onClick={() => onChange(!value)}
      >
        <span className="gta-rect-knob" aria-hidden="true" />
      </button>
      <button type="button" className={`gta-switch-text ${value ? 'active' : ''}`} onClick={() => onChange(true)}>
        on
      </button>
    </div>
  </div>
);

const DemoModeSwitch: React.FC = () => {
  const [on, setOn] = useState(() => demoMode.get());
  useEffect(() => demoMode.subscribe(setOn), []);
  return <SettingsSwitch label="Demo mode" value={on} onChange={(v) => demoMode.set(v)} />;
};

const VolumeSlider: React.FC<{ channel: VolumeChannel; label: string }> = ({ channel, label }) => {
  const [value, setValue] = useState(() => volumeSettings.get()[channel]);
  useEffect(() => volumeSettings.subscribe((v) => setValue(v[channel])), [channel]);
  const percent = Math.round(value * 100);
  return (
    <div className="gta-settings-row">
      <span className="gta-settings-label">{label}</span>
      <div className="gta-volume-group">
        <input
          type="range"
          className="gta-volume-slider"
          min={0}
          max={100}
          step={1}
          value={percent}
          aria-label={`${label} volume`}
          style={{ '--fill': `${percent}%` } as React.CSSProperties}
          onChange={(e) => volumeSettings.set(channel, Number(e.target.value) / 100)}
        />
        <span className="gta-volume-value">{percent}</span>
      </div>
    </div>
  );
};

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
            <SettingsSwitch label="Additional cars" value={additionalCars} onChange={setAdditionalCars} />
            <DemoModeSwitch />
            <div className="gta-settings-divider" aria-hidden="true" />
            {VOLUME_SLIDERS.map((s) => (
              <VolumeSlider key={s.channel} channel={s.channel} label={s.label} />
            ))}
          </div>
        )}
      </div>

      {/* Minimal dots when loading, neon purple PLAY button when ready */}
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
            <span className="gta-loader-dot">.</span>
            <span className="gta-loader-dot">.</span>
            <span className="gta-loader-dot">.</span>
          </div>
        )}
      </div>
    </div>
  );
};
