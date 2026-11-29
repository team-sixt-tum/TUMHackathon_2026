import React from 'react';
import { Ban, Phone } from 'lucide-react';
import { RADIO_CARA, RADIO_OFF, RADIO_TRACKS } from '../config/radioConfig';

interface RadioWheelProps {
  /** Highlighted slot: a RADIO_TRACKS index, or RADIO_OFF */
  selected: number;
  /** Song that is loaded right now */
  playingIndex: number;
  radioOn: boolean;
  isMobile?: boolean;
  onSelectSlot?: (slot: number) => void;
  onClose?: () => void;
}

/** Distance of the slot centres from the wheel centre (px) */
const RADIUS = 205;

/**
 * In-car radio wheel. The "Radio off" slot sits at the bottom centre, the songs follow
 * clockwise around the circle, each shown with its cover. Arrow keys move the highlight
 * (handled in GameEngine); the centre shows the highlighted song or "Radio off".
 */
export const RadioWheel: React.FC<RadioWheelProps> = ({
  selected,
  playingIndex,
  radioOn,
  isMobile = false,
  onSelectSlot,
  onClose,
}) => {
  const count = RADIO_TRACKS.length;
  if (count === 0) return null;
  const slots = count + 2;
  const place = (pos: number) => {
    const angle = Math.PI / 2 + (pos / slots) * Math.PI * 2;
    return `translate(${Math.cos(angle) * RADIUS}px, ${Math.sin(angle) * RADIUS}px) translate(-50%, -50%)`;
  };
  const offSelected = selected === RADIO_OFF;
  const caraSelected = selected === RADIO_CARA;
  const current = offSelected || caraSelected ? null : (RADIO_TRACKS[selected] ?? RADIO_TRACKS[0]);

  return (
    <div
      className="radio-wheel-backdrop"
      role="dialog"
      aria-label="Radio"
      onClick={isMobile ? () => onClose?.() : undefined}
    >
      <div className="radio-wheel" onClick={(e) => e.stopPropagation()}>
        <div className="radio-wheel-ring" />

        <div
          className={`radio-slot radio-slot-off${offSelected ? ' selected' : ''}`}
          style={{ transform: place(0) }}
          title="Radio off"
          onClick={() => onSelectSlot?.(RADIO_OFF)}
        >
          <Ban className="radio-off-icon" strokeWidth={2.6} />
        </div>

        {RADIO_TRACKS.map((track, i) => {
          const isSelected = i === selected;
          const isPlaying = radioOn && i === playingIndex;
          return (
            <div
              key={track.url}
              className={`radio-slot${isSelected ? ' selected' : ''}${isPlaying ? ' playing' : ''}`}
              style={{ transform: place(i + 1) }}
              title={`${track.title} — ${track.artist}`}
              onClick={() => onSelectSlot?.(i)}
            >
              <img className="radio-slot-cover" src={track.cover} alt="" draggable={false} />
            </div>
          );
        })}

        <div
          className={`radio-slot radio-slot-cara${caraSelected ? ' selected' : ''}`}
          style={{ transform: place(count + 1) }}
          title="Call Cara"
          onClick={() => onSelectSlot?.(RADIO_CARA)}
        >
          <Phone className="radio-cara-icon" strokeWidth={2.4} />
          <span className="radio-cara-label">CARA</span>
        </div>

        <div className="radio-wheel-center" onClick={isMobile ? () => onClose?.() : undefined}>
          {current ? (
            <>
              <img className="radio-wheel-cover" src={current.cover} alt="" draggable={false} />
              <div className="radio-wheel-label">
                SIXT FM · {selected + 1}/{count}
              </div>
              <div className="radio-wheel-title">{current.title}</div>
              <div className="radio-wheel-artist">{current.artist}</div>
            </>
          ) : caraSelected ? (
            <div className="radio-wheel-off-text radio-wheel-cara-text">
              Call Cara
              <small>Trip tips &amp; extras · Enter to dial</small>
            </div>
          ) : (
            <div className="radio-wheel-off-text">Radio off</div>
          )}
          <div className="radio-wheel-hint">
            {isMobile ? (
              'Tap track · Tap center to close'
            ) : (
              <>
                <kbd>←</kbd>
                <kbd>→</kbd> Change · <kbd>R</kbd> Close
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
