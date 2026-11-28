import React from 'react';
import { STICKER_CATALOG } from '../config/stickerConfig';

interface StickerWheelProps {
  /** Highlighted sticker index in STICKER_CATALOG */
  selected: number;
  /** Human-readable name of the surface currently targeted (e.g. "Hauswand", "BMW M4 Competition") */
  targetLabel: string | null;
}

/** Distance of the slot centres from the wheel centre (px) — slightly wider than radio wheel to fit 15 stickers cleanly */
const RADIUS = 232;

/**
 * On-foot sticker wheel (K). Styled just like the in-car RadioWheel:
 * arrow keys step around the circle, Enter sticks the highlighted sticker onto the surface in front
 * of the character, and K / Esc closes it.
 */
export const StickerWheel: React.FC<StickerWheelProps> = ({ selected, targetLabel }) => {
  const count = STICKER_CATALOG.length;
  if (count === 0) return null;

  const place = (pos: number) => {
    // start at the top (-pi/2) and go clockwise
    const angle = -Math.PI / 2 + (pos / count) * Math.PI * 2;
    return `translate(${Math.cos(angle) * RADIUS}px, ${Math.sin(angle) * RADIUS}px) translate(-50%, -50%)`;
  };

  const current = STICKER_CATALOG[selected] ?? STICKER_CATALOG[0];

  return (
    <div className="radio-wheel-backdrop sticker-wheel-backdrop" role="dialog" aria-label="Sticker auswählen">
      <div className="radio-wheel sticker-wheel">
        <div className="radio-wheel-ring sticker-wheel-ring" />

        {STICKER_CATALOG.map((sticker, i) => {
          const isSelected = i === selected;
          return (
            <div
              key={sticker.id}
              className={`radio-slot sticker-slot${isSelected ? ' selected' : ''}`}
              style={{ transform: place(i) }}
              title={sticker.title}
            >
              <img
                className="sticker-slot-img"
                src={sticker.url}
                alt={sticker.title}
                draggable={false}
              />
            </div>
          );
        })}

        <div className="radio-wheel-center sticker-wheel-center">
          <div className="sticker-wheel-preview-wrap">
            <img
              className="sticker-wheel-preview"
              src={current.url}
              alt={current.title}
              draggable={false}
            />
          </div>
          <div className="radio-wheel-label">
            SIXT STICKER · {selected + 1}/{count}
          </div>
          <div className="radio-wheel-title">{current.title}</div>
          <div className="radio-wheel-artist">
            {targetLabel ? `Ziel: ${targetLabel}` : current.tagline}
          </div>
          <div className="radio-wheel-hint">
            <kbd>←</kbd>
            <kbd>→</kbd> Wählen · <kbd>Enter</kbd> Kleben · <kbd>K</kbd> Zu
          </div>
        </div>
      </div>
    </div>
  );
};
