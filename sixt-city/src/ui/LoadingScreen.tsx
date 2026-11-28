import React, { useCallback, useEffect, useState } from 'react';
import { Play } from 'lucide-react';

interface LoadingScreenProps {
  ready: boolean;
  onStart: () => void;
}

interface LoadingSlide {
  id: string;
  image: string;
}

const SLIDES: LoadingSlide[] = [
  { id: 'bmw-m850i-ad', image: '/loading/slide-01-bmw-m850i-ad.jpg' },
  { id: 'hackatum-team', image: '/loading/slide-02-hackatum-team.jpg' },
  { id: 'audi-ai-ad', image: '/loading/slide-03-audi-ai-ad.jpg' },
  { id: 'amg-c63-ad', image: '/loading/slide-04-amg-c63-ad.jpg' },
  { id: 'bmw-z4-ad', image: '/loading/slide-05-bmw-z4-ad.jpg' },
  { id: 'maserati-ghibli-ad', image: '/loading/slide-06-maserati-ghibli-ad.jpg' },
];

const SLIDE_DURATION_MS = 5000;

export const LoadingScreen: React.FC<LoadingScreenProps> = ({ ready, onStart }) => {
  const [activeSlide, setActiveSlide] = useState(0);
  const [exiting, setExiting] = useState(false);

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
    if (!ready) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        handlePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ready, handlePlay]);

  return (
    <div className={`gta-loader-root ${exiting ? 'gta-loader-exit' : ''}`}>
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
          <div className="gta-minimal-loader" role="status" aria-label="Loading">
            <span className="gta-spinner-ring" />
            <span className="gta-loader-label">LOADING</span>
          </div>
        )}
      </div>
    </div>
  );
};
